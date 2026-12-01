//! GoldSrc BSP30 parser, texture/lightmap atlas builder, and Hull 1 standing player collision.
//! Pure Rust — compiles identically on native desktop targets and `wasm32-unknown-unknown`.

use bytemuck::{Pod, Zeroable};
use crate::Vec3;
use std::collections::BTreeMap;

const LUMP_ENTITIES: usize = 0;
const LUMP_PLANES: usize = 1;
const LUMP_TEXTURES: usize = 2;
const LUMP_VERTICES: usize = 3;
const LUMP_TEXINFO: usize = 6;
const LUMP_FACES: usize = 7;
const LUMP_LIGHTING: usize = 8;
const LUMP_CLIPNODES: usize = 9;
const LUMP_EDGES: usize = 12;
const LUMP_SURFEDGES: usize = 13;
const LUMP_MODELS: usize = 14;

pub const BSP_CONTENTS_EMPTY: i32 = -1;
pub const BSP_CONTENTS_SOLID: i32 = -2;
const DISTANCE_EPSILON: f32 = 1.0 / 32.0;

#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct BspVertex {
    pub pos: [f32; 3],
    pub normal: [f32; 3],
    pub uv: [f32; 2],
    pub lm_uv: [f32; 2],
}

#[derive(Clone, Debug)]
pub struct RgbaImage {
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub data: Vec<u8>,
}

#[derive(Clone, Debug)]
pub struct BspBatch {
    pub texture_index: usize,
    pub index_start: u32,
    pub index_count: u32,
    pub is_sky: bool,
    pub is_liquid: bool,
}

#[derive(Clone, Debug)]
pub struct BspRenderData {
    pub vertices: Vec<BspVertex>,
    pub indices: Vec<u32>,
    pub batches: Vec<BspBatch>,
    pub textures: Vec<RgbaImage>,
    pub lightmap: RgbaImage,
    pub spawn_origin: Vec3,
    pub spawn_yaw: f32,
}

#[derive(Clone, Copy, Debug)]
pub struct BspPlane {
    pub normal: Vec3,
    pub dist: f32,
}

#[derive(Clone, Copy, Debug)]
pub struct BspClipNode {
    pub plane_index: usize,
    pub children: [i32; 2],
}

#[derive(Clone, Copy, Debug)]
pub struct HullTrace {
    pub all_solid: bool,
    pub start_solid: bool,
    pub fraction: f32,
    pub end_position: Vec3,
    pub plane_normal: Vec3,
}

#[derive(Clone, Debug)]
pub struct BspCollision {
    pub planes: Vec<BspPlane>,
    pub clipnodes: Vec<BspClipNode>,
    pub head_node: i32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BspEntity {
    pub classname: String,
    pub properties: BTreeMap<String, String>,
}

impl BspEntity {
    pub fn prop(&self, key: &str) -> Option<&str> {
        self.properties.get(key).map(String::as_str)
    }

    pub fn prop_vec3(&self, key: &str) -> Option<Vec3> {
        let val = self.prop(key)?;
        let mut nums = val.split_whitespace().filter_map(|t| t.parse::<f32>().ok());
        let x = nums.next()?;
        let y = nums.next()?;
        let z = nums.next()?;
        if x.is_finite() && y.is_finite() && z.is_finite() {
            Some(Vec3::new(x, y, z))
        } else {
            None
        }
    }

    pub fn prop_f32(&self, key: &str, default: f32) -> f32 {
        self.prop(key)
            .and_then(|s| s.trim().parse::<f32>().ok())
            .filter(|v| v.is_finite())
            .unwrap_or(default)
    }

    pub fn prop_i32(&self, key: &str, default: i32) -> i32 {
        self.prop(key)
            .and_then(|s| s.trim().parse::<i32>().ok())
            .unwrap_or(default)
    }
}

#[derive(Clone, Debug)]
pub struct Bsp30World {
    pub render: BspRenderData,
    pub collision: BspCollision,
    pub entities: Vec<BspEntity>,
}

struct TexInfo {
    s_vec: Vec3,
    s_off: f32,
    t_vec: Vec3,
    t_off: f32,
    miptex: usize,
    flags: i32,
}

struct BspFace {
    plane_num: usize,
    side: u16,
    first_edge: i32,
    num_edges: u16,
    texinfo: usize,
    styles: [u8; 4],
    light_ofs: i32,
}

struct BspModel {
    headnodes: [i32; 4],
    first_face: u32,
    num_faces: u32,
}

fn read_i16(bytes: &[u8], off: usize) -> i16 {
    i16::from_le_bytes(bytes[off..off + 2].try_into().unwrap())
}

fn read_u16(bytes: &[u8], off: usize) -> u16 {
    u16::from_le_bytes(bytes[off..off + 2].try_into().unwrap())
}

fn read_i32(bytes: &[u8], off: usize) -> i32 {
    i32::from_le_bytes(bytes[off..off + 4].try_into().unwrap())
}

fn read_u32(bytes: &[u8], off: usize) -> u32 {
    u32::from_le_bytes(bytes[off..off + 4].try_into().unwrap())
}

fn read_f32(bytes: &[u8], off: usize) -> f32 {
    f32::from_le_bytes(bytes[off..off + 4].try_into().unwrap())
}

fn fallback_texture(name: &str, seed: usize) -> RgbaImage {
    let w = 64u32;
    let h = 64u32;
    let hue = ((seed * 67 + 29) % 256) as u8;
    let a = [
        80u8.saturating_add(hue / 3),
        90u8.saturating_add((hue.wrapping_mul(3)) / 4),
        105u8.saturating_add((255 - hue) / 3),
        255,
    ];
    let b = [
        a[0].saturating_sub(18),
        a[1].saturating_sub(18),
        a[2].saturating_sub(18),
        255,
    ];
    let mut data = vec![0u8; (w * h * 4) as usize];
    for y in 0..h {
        for x in 0..w {
            let c = if ((x / 16) + (y / 16)) % 2 == 0 { a } else { b };
            let i = ((y * w + x) * 4) as usize;
            data[i..i + 4].copy_from_slice(&c);
        }
    }
    RgbaImage {
        name: name.to_string(),
        width: w,
        height: h,
        data,
    }
}

fn parse_textures(lump: &[u8]) -> Vec<RgbaImage> {
    if lump.len() < 4 {
        return vec![fallback_texture("default", 0)];
    }
    let raw_count = read_i32(lump, 0).max(0) as usize;
    let max_entries = lump.len().saturating_sub(4) / 4;
    let count = raw_count.min(max_entries);
    let mut out = Vec::with_capacity(count);
    for i in 0..count {
        let ptr_off = 4 + i * 4;
        if ptr_off + 4 > lump.len() {
            out.push(fallback_texture("missing", i));
            continue;
        }
        let tex_off = read_i32(lump, ptr_off);
        if tex_off < 0
            || (tex_off as usize)
                .checked_add(40)
                .is_none_or(|e| e > lump.len())
        {
            out.push(fallback_texture("missing", i));
            continue;
        }
        let base = tex_off as usize;
        let name_bytes = &lump[base..base + 16];
        let nul = name_bytes.iter().position(|&b| b == 0).unwrap_or(16);
        let name = String::from_utf8_lossy(&name_bytes[..nul]).to_string();
        let width = read_u32(lump, base + 16).max(1);
        let height = read_u32(lump, base + 20).max(1);
        let mip0 = read_u32(lump, base + 24) as usize;
        let mip3 = read_u32(lump, base + 36) as usize;

        if mip0 == 0 || mip3 == 0 {
            out.push(fallback_texture(&name, i));
            continue;
        }
        let Some(px_count) = (width as usize).checked_mul(height as usize) else {
            out.push(fallback_texture(&name, i));
            continue;
        };
        let mip3_size = ((width as usize) / 8).max(1) * ((height as usize) / 8).max(1);
        let Some(mip0_end) = base.checked_add(mip0).and_then(|v| v.checked_add(px_count)) else {
            out.push(fallback_texture(&name, i));
            continue;
        };
        let Some(pal_off) = base
            .checked_add(mip3)
            .and_then(|v| v.checked_add(mip3_size))
            .and_then(|v| v.checked_add(2))
        else {
            out.push(fallback_texture(&name, i));
            continue;
        };
        let Some(pal_end) = pal_off.checked_add(256 * 3) else {
            out.push(fallback_texture(&name, i));
            continue;
        };
        if mip0_end > lump.len() || pal_end > lump.len() {
            out.push(fallback_texture(&name, i));
            continue;
        }

        let is_masked = name.starts_with('{');
        let indices = &lump[base + mip0..base + mip0 + px_count];
        let palette = &lump[pal_off..pal_off + 256 * 3];
        let mut rgba = vec![0u8; px_count * 4];
        for (p, &idx) in indices.iter().enumerate() {
            let pi = (idx as usize) * 3;
            let o = p * 4;
            if is_masked && idx == 255 {
                rgba[o..o + 4].copy_from_slice(&[0, 0, 0, 0]);
            } else {
                rgba[o] = palette[pi];
                rgba[o + 1] = palette[pi + 1];
                rgba[o + 2] = palette[pi + 2];
                rgba[o + 3] = 255;
            }
        }
        out.push(RgbaImage {
            name,
            width,
            height,
            data: rgba,
        });
    }
    if out.is_empty() {
        out.push(fallback_texture("default", 0));
    }
    out
}

fn parse_entities(entities_str: &str) -> Vec<BspEntity> {
    let mut out = Vec::new();
    let mut in_entity = false;
    let mut classname = String::new();
    let mut properties = BTreeMap::new();

    for raw_line in entities_str.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with("//") {
            continue;
        }
        if line == "{" {
            in_entity = true;
            classname.clear();
            properties.clear();
        } else if line == "}" {
            if in_entity {
                out.push(BspEntity {
                    classname: std::mem::take(&mut classname),
                    properties: std::mem::take(&mut properties),
                });
            }
            in_entity = false;
        } else if in_entity {
            let mut parts = line.split('"');
            let _ = parts.next();
            let Some(key) = parts.next() else { continue };
            let _ = parts.next();
            let Some(val) = parts.next() else { continue };
            if key == "classname" {
                classname = val.to_string();
            }
            properties.insert(key.to_string(), val.to_string());
        }
    }
    out
}

fn find_spawn(entities: &[BspEntity]) -> (Vec3, f32) {
    for ent in entities {
        if ent.classname == "info_player_start"
            && let Some(pos) = ent.prop_vec3("origin")
        {
            let angle = ent.prop_f32("angle", 0.0);
            return (pos, angle.to_radians());
        }
    }
    (Vec3::new(0.0, 0.0, 64.0), 0.0)
}

fn is_tool_texture(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "clip" | "trigger" | "aaatrigger" | "hint" | "skip" | "origin" | "null" | "bevel"
    )
}

struct LightmapPacker {
    width: u32,
    height: u32,
    cursor_x: u32,
    cursor_y: u32,
    row_h: u32,
    data: Vec<u8>,
}

impl LightmapPacker {
    fn new(width: u32, height: u32) -> Self {
        let mut data = vec![255u8; (width * height * 4) as usize];
        // Reserve top-left 4x4 block as fullbright white (128 = 1.0x after 2x overbright)
        for y in 0..4 {
            for x in 0..4 {
                let i = ((y * width + x) * 4) as usize;
                data[i] = 160;
                data[i + 1] = 160;
                data[i + 2] = 160;
                data[i + 3] = 255;
            }
        }
        Self {
            width,
            height,
            cursor_x: 6,
            cursor_y: 1,
            row_h: 5,
            data,
        }
    }

    fn alloc(&mut self, w: u32, h: u32, rgb: &[u8]) -> Option<(u32, u32)> {
        let pad_w = w + 2;
        let pad_h = h + 2;
        if self.cursor_x + pad_w > self.width {
            self.cursor_x = 1;
            self.cursor_y += self.row_h + 1;
            self.row_h = 0;
        }
        if self.cursor_y + pad_h > self.height {
            return None;
        }
        let ox = self.cursor_x + 1;
        let oy = self.cursor_y + 1;
        self.cursor_x += pad_w;
        self.row_h = self.row_h.max(pad_h);

        let sample = |sx: u32, sy: u32| -> [u8; 4] {
            let cx = sx.min(w - 1);
            let cy = sy.min(h - 1);
            let idx = ((cy * w + cx) * 3) as usize;
            if idx + 2 < rgb.len() {
                [rgb[idx], rgb[idx + 1], rgb[idx + 2], 255]
            } else {
                [160, 160, 160, 255]
            }
        };

        // Write pixels + 1px clamped border to eliminate bilinear seam bleed
        for dy in -1i32..=(h as i32) {
            for dx in -1i32..=(w as i32) {
                let sx = dx.clamp(0, w as i32 - 1) as u32;
                let sy = dy.clamp(0, h as i32 - 1) as u32;
                let px = (ox as i32 + dx) as u32;
                let py = (oy as i32 + dy) as u32;
                let dst = ((py * self.width + px) * 4) as usize;
                self.data[dst..dst + 4].copy_from_slice(&sample(sx, sy));
            }
        }
        Some((ox, oy))
    }

    fn finish(self) -> RgbaImage {
        RgbaImage {
            name: "lightmap_atlas".to_string(),
            width: self.width,
            height: self.height,
            data: self.data,
        }
    }
}

impl Bsp30World {
    pub fn parse(bytes: &[u8]) -> Result<Self, String> {
        if bytes.len() < 4 + 15 * 8 {
            return Err("BSP buffer too small".into());
        }
        let version = read_i32(bytes, 0);
        if version != 30 {
            return Err(format!("Expected GoldSrc BSP version 30, got {version}"));
        }

        let lump = |id: usize| -> Result<&[u8], String> {
            let off_i32 = read_i32(bytes, 4 + id * 8);
            let len_i32 = read_i32(bytes, 8 + id * 8);
            if off_i32 < 0 || len_i32 < 0 {
                return Err(format!("Lump {id} has negative offset or length"));
            }
            let off = off_i32 as usize;
            let len = len_i32 as usize;
            let end = off
                .checked_add(len)
                .ok_or_else(|| format!("Lump {id} offset overflow"))?;
            if end > bytes.len() {
                return Err(format!("Lump {id} out of bounds"));
            }
            Ok(&bytes[off..end])
        };

        let entities_lump = lump(LUMP_ENTITIES)?;
        let entities_str = String::from_utf8_lossy(entities_lump);
        let entities = parse_entities(&entities_str);
        let (raw_spawn, spawn_yaw) = find_spawn(&entities);

        let planes_lump = lump(LUMP_PLANES)?;
        let planes: Vec<BspPlane> = (0..planes_lump.len() / 20)
            .map(|i| {
                let o = i * 20;
                BspPlane {
                    normal: Vec3::new(
                        read_f32(planes_lump, o),
                        read_f32(planes_lump, o + 4),
                        read_f32(planes_lump, o + 8),
                    ),
                    dist: read_f32(planes_lump, o + 12),
                }
            })
            .collect();

        let textures = parse_textures(lump(LUMP_TEXTURES)?);

        let verts_lump = lump(LUMP_VERTICES)?;
        let bsp_verts: Vec<Vec3> = (0..verts_lump.len() / 12)
            .map(|i| {
                let o = i * 12;
                Vec3::new(
                    read_f32(verts_lump, o),
                    read_f32(verts_lump, o + 4),
                    read_f32(verts_lump, o + 8),
                )
            })
            .collect();

        let texinfo_lump = lump(LUMP_TEXINFO)?;
        let texinfos: Vec<TexInfo> = (0..texinfo_lump.len() / 40)
            .map(|i| {
                let o = i * 40;
                TexInfo {
                    s_vec: Vec3::new(
                        read_f32(texinfo_lump, o),
                        read_f32(texinfo_lump, o + 4),
                        read_f32(texinfo_lump, o + 8),
                    ),
                    s_off: read_f32(texinfo_lump, o + 12),
                    t_vec: Vec3::new(
                        read_f32(texinfo_lump, o + 16),
                        read_f32(texinfo_lump, o + 20),
                        read_f32(texinfo_lump, o + 24),
                    ),
                    t_off: read_f32(texinfo_lump, o + 28),
                    miptex: read_i32(texinfo_lump, o + 32).max(0) as usize,
                    flags: read_i32(texinfo_lump, o + 36),
                }
            })
            .collect();

        let faces_lump = lump(LUMP_FACES)?;
        let faces: Vec<BspFace> = (0..faces_lump.len() / 20)
            .map(|i| {
                let o = i * 20;
                BspFace {
                    plane_num: read_u16(faces_lump, o) as usize,
                    side: read_u16(faces_lump, o + 2),
                    first_edge: read_i32(faces_lump, o + 4),
                    num_edges: read_u16(faces_lump, o + 8),
                    texinfo: read_u16(faces_lump, o + 10) as usize,
                    styles: [
                        faces_lump[o + 12],
                        faces_lump[o + 13],
                        faces_lump[o + 14],
                        faces_lump[o + 15],
                    ],
                    light_ofs: read_i32(faces_lump, o + 16),
                }
            })
            .collect();

        let lighting_lump = lump(LUMP_LIGHTING)?;

        let clip_lump = lump(LUMP_CLIPNODES)?;
        let clip_count = clip_lump.len() / 8;
        let mut clipnodes = Vec::with_capacity(clip_count);
        for i in 0..clip_count {
            let o = i * 8;
            let plane_raw = read_i32(clip_lump, o);
            if plane_raw < 0 || (plane_raw as usize) >= planes.len() {
                return Err(format!("Clipnode {i} plane_index {plane_raw} out of bounds"));
            }
            let children = [
                read_i16(clip_lump, o + 4) as i32,
                read_i16(clip_lump, o + 6) as i32,
            ];
            for child in children {
                if child >= 0 && (child as usize) >= clip_count {
                    return Err(format!("Clipnode {i} child {child} out of bounds"));
                }
            }
            clipnodes.push(BspClipNode {
                plane_index: plane_raw as usize,
                children,
            });
        }

        let edges_lump = lump(LUMP_EDGES)?;
        let edges: Vec<[u16; 2]> = (0..edges_lump.len() / 4)
            .map(|i| {
                let o = i * 4;
                [read_u16(edges_lump, o), read_u16(edges_lump, o + 2)]
            })
            .collect();

        let surf_lump = lump(LUMP_SURFEDGES)?;
        let surfedges: Vec<i32> = (0..surf_lump.len() / 4)
            .map(|i| read_i32(surf_lump, i * 4))
            .collect();

        let models_lump = lump(LUMP_MODELS)?;
        let models: Vec<BspModel> = (0..models_lump.len() / 64)
            .map(|i| {
                let o = i * 64;
                BspModel {
                    headnodes: [
                        read_i32(models_lump, o + 36),
                        read_i32(models_lump, o + 40),
                        read_i32(models_lump, o + 44),
                        read_i32(models_lump, o + 48),
                    ],
                    first_face: read_u32(models_lump, o + 56),
                    num_faces: read_u32(models_lump, o + 60),
                }
            })
            .collect();

        let head_node = models.first().map(|m| m.headnodes[1]).unwrap_or(-1);
        if head_node >= 0 && (head_node as usize) >= clipnodes.len() {
            return Err(format!("Model 0 headnode {head_node} out of bounds"));
        }
        let collision = BspCollision {
            planes: planes.clone(),
            clipnodes,
            head_node,
        };

        // Snap spawn cleanly onto the floor beneath info_player_start
        let floor_trace = collision.trace_hull(
            raw_spawn,
            Vec3::new(raw_spawn.x, raw_spawn.y, raw_spawn.z - 72.0),
        );
        let spawn_origin = if !floor_trace.start_solid && floor_trace.fraction < 1.0 {
            floor_trace.end_position
        } else {
            raw_spawn
        };

        // Build per-texture triangle buckets for world model (model 0) + all brush submodels
        let mut packer = LightmapPacker::new(1024, 1024);
        let mut per_tex: Vec<(bool, bool, Vec<BspVertex>, Vec<u32>)> = textures
            .iter()
            .map(|t| {
                let lower = t.name.to_ascii_lowercase();
                let is_sky = lower == "sky";
                let is_liquid = lower.starts_with('!')
                    || lower.starts_with('*')
                    || lower.contains("water")
                    || lower.contains("lava");
                (is_sky, is_liquid, Vec::new(), Vec::new())
            })
            .collect();

        let face_range = if let Some(m0) = models.first() {
            // Render all faces (world + brush entities like tables/stairs/pillars)
            let _ = (m0.first_face, m0.num_faces);
            0..faces.len()
        } else {
            0..faces.len()
        };

        for face in &faces[face_range] {
            if face.num_edges < 3 || face.texinfo >= texinfos.len() || face.plane_num >= planes.len()
            {
                continue;
            }
            let ti = &texinfos[face.texinfo];
            if ti.miptex >= textures.len() {
                continue;
            }
            let tex = &textures[ti.miptex];
            if is_tool_texture(&tex.name) {
                continue;
            }
            let is_sky = tex.name.eq_ignore_ascii_case("sky");
            let mut normal = planes[face.plane_num].normal;
            if face.side != 0 {
                normal = normal.scale(-1.0);
            }

            let mut poly_pos = Vec::with_capacity(face.num_edges as usize);
            let mut poly_st = Vec::with_capacity(face.num_edges as usize);
            let mut min_s = f32::INFINITY;
            let mut max_s = f32::NEG_INFINITY;
            let mut min_t = f32::INFINITY;
            let mut max_t = f32::NEG_INFINITY;

            if face.first_edge < 0 {
                return Err(format!("BSP face negative first_edge {}", face.first_edge));
            }
            let first_edge = face.first_edge as usize;
            for e_i in 0..(face.num_edges as usize) {
                let se_idx = first_edge
                    .checked_add(e_i)
                    .filter(|&idx| idx < surfedges.len())
                    .ok_or_else(|| "BSP face surfedge index out of bounds".to_string())?;
                let se = surfedges[se_idx];
                let edge_idx = se.unsigned_abs() as usize;
                let edge = edges
                    .get(edge_idx)
                    .ok_or_else(|| format!("BSP face edge index {edge_idx} out of bounds"))?;
                let v_idx = if se >= 0 {
                    edge[0] as usize
                } else {
                    edge[1] as usize
                };
                if v_idx >= bsp_verts.len() {
                    return Err(format!("BSP face vertex index {v_idx} out of bounds"));
                }
                let p = bsp_verts[v_idx];
                let s = p.dot(ti.s_vec) + ti.s_off;
                let t = p.dot(ti.t_vec) + ti.t_off;
                min_s = min_s.min(s);
                max_s = max_s.max(s);
                min_t = min_t.min(t);
                max_t = max_t.max(t);
                poly_pos.push(p);
                poly_st.push((s, t));
            }
            if poly_pos.len() < 3 {
                continue;
            }

            let bmin_s = (min_s / 16.0).floor();
            let bmax_s = (max_s / 16.0).ceil();
            let bmin_t = (min_t / 16.0).floor();
            let bmax_t = (max_t / 16.0).ceil();
            let span_s = if bmax_s.is_finite() && bmin_s.is_finite() {
                (bmax_s - bmin_s).clamp(0.0, 255.0)
            } else {
                0.0
            };
            let span_t = if bmax_t.is_finite() && bmin_t.is_finite() {
                (bmax_t - bmin_t).clamp(0.0, 255.0)
            } else {
                0.0
            };
            let lm_w = (span_s as i32 + 1).clamp(1, 256) as u32;
            let lm_h = (span_t as i32 + 1).clamp(1, 256) as u32;

            let lm_bytes = (lm_w as usize)
                .checked_mul(lm_h as usize)
                .and_then(|px| px.checked_mul(3));
            let has_light = !is_sky
                && (ti.flags & 1) == 0
                && face.light_ofs >= 0
                && face.styles[0] != 255
                && lm_bytes
                    .and_then(|n| (face.light_ofs as usize).checked_add(n))
                    .is_some_and(|end| end <= lighting_lump.len());

            let lm_slot = if has_light {
                let start = face.light_ofs as usize;
                let slice = &lighting_lump[start..start + (lm_w * lm_h * 3) as usize];
                packer.alloc(lm_w, lm_h, slice)
            } else {
                None
            };

            let aw = packer.width as f32;
            let ah = packer.height as f32;
            let tw = tex.width as f32;
            let th = tex.height as f32;

            let (_, _, verts, idxs) = &mut per_tex[ti.miptex];
            let base_v = verts.len() as u32;
            for (p, &(s, t)) in poly_pos.iter().zip(poly_st.iter()) {
                let lm_uv = if let Some((ox, oy)) = lm_slot {
                    let ls = (s / 16.0) - bmin_s + 0.5;
                    let lt = (t / 16.0) - bmin_t + 0.5;
                    [(ox as f32 + ls) / aw, (oy as f32 + lt) / ah]
                } else {
                    [2.0 / aw, 2.0 / ah]
                };
                verts.push(BspVertex {
                    pos: p.to_array(),
                    normal: normal.to_array(),
                    uv: [s / tw, t / th],
                    lm_uv,
                });
            }

            // GoldSrc face winding is CW when viewed from front; emit CCW for wgpu FrontFace::Ccw
            for i in 1..(poly_pos.len() as u32 - 1) {
                idxs.push(base_v);
                idxs.push(base_v + i + 1);
                idxs.push(base_v + i);
            }
        }

        let mut all_verts = Vec::new();
        let mut all_indices = Vec::new();
        let mut batches = Vec::new();

        for (tex_idx, (is_sky, is_liquid, verts, idxs)) in per_tex.into_iter().enumerate() {
            if idxs.is_empty() {
                continue;
            }
            let v_offset = all_verts.len() as u32;
            let i_start = all_indices.len() as u32;
            all_verts.extend(verts);
            all_indices.extend(idxs.into_iter().map(|i| i + v_offset));
            batches.push(BspBatch {
                texture_index: tex_idx,
                index_start: i_start,
                index_count: (all_indices.len() as u32) - i_start,
                is_sky,
                is_liquid,
            });
        }

        Ok(Self {
            render: BspRenderData {
                vertices: all_verts,
                indices: all_indices,
                batches,
                textures,
                lightmap: packer.finish(),
                spawn_origin,
                spawn_yaw,
            },
            collision,
            entities,
        })
    }
}

impl BspCollision {
    fn plane_diff(&self, plane_index: usize, p: Vec3) -> Option<f32> {
        let pl = self.planes.get(plane_index)?;
        Some(pl.normal.dot(p) - pl.dist)
    }

    pub fn point_contents(&self, head_node: i32, point: Vec3) -> i32 {
        let mut node = head_node;
        let max_visits = self.clipnodes.len().max(1) + 1;
        for _ in 0..max_visits {
            if node < 0 {
                return node;
            }
            let Some(cn) = self.clipnodes.get(node as usize) else {
                return BSP_CONTENTS_SOLID;
            };
            let Some(diff) = self.plane_diff(cn.plane_index, point) else {
                return BSP_CONTENTS_SOLID;
            };
            node = if diff < 0.0 {
                cn.children[1]
            } else {
                cn.children[0]
            };
        }
        BSP_CONTENTS_SOLID
    }

    pub fn trace_hull(&self, start: Vec3, end: Vec3) -> HullTrace {
        if self.head_node < 0 {
            let solid = self.head_node == BSP_CONTENTS_SOLID;
            return HullTrace {
                all_solid: solid,
                start_solid: solid,
                fraction: if solid { 0.0 } else { 1.0 },
                end_position: if solid { start } else { end },
                plane_normal: Vec3::ZERO,
            };
        }

        let mut trace = HullTrace {
            all_solid: true,
            start_solid: false,
            fraction: 1.0,
            end_position: end,
            plane_normal: Vec3::ZERO,
        };
        let mut visits = 0usize;
        let max_visits = (self.clipnodes.len() * 8).max(64);
        self.visit_hull(
            self.head_node,
            0.0,
            1.0,
            start,
            end,
            &mut trace,
            &mut visits,
            max_visits,
        );
        trace
    }

    #[allow(clippy::too_many_arguments)]
    fn visit_hull(
        &self,
        node: i32,
        p1f: f32,
        p2f: f32,
        p1: Vec3,
        p2: Vec3,
        trace: &mut HullTrace,
        visits: &mut usize,
        max_visits: usize,
    ) -> bool {
        *visits += 1;
        if *visits > max_visits {
            return false;
        }
        if node < 0 {
            if node != BSP_CONTENTS_SOLID {
                trace.all_solid = false;
            } else {
                trace.start_solid = true;
            }
            return true;
        }

        let Some(cn) = self.clipnodes.get(node as usize) else {
            return false;
        };
        let (Some(t1), Some(t2)) = (
            self.plane_diff(cn.plane_index, p1),
            self.plane_diff(cn.plane_index, p2),
        ) else {
            return false;
        };

        if t1 >= 0.0 && t2 >= 0.0 {
            return self.visit_hull(
                cn.children[0],
                p1f,
                p2f,
                p1,
                p2,
                trace,
                visits,
                max_visits,
            );
        }
        if t1 < 0.0 && t2 < 0.0 {
            return self.visit_hull(
                cn.children[1],
                p1f,
                p2f,
                p1,
                p2,
                trace,
                visits,
                max_visits,
            );
        }

        let side = if t1 < 0.0 { 1usize } else { 0usize };
        let denom = t1 - t2;
        let frac = if denom == 0.0 {
            0.5
        } else {
            ((t1 + if side == 1 { DISTANCE_EPSILON } else { -DISTANCE_EPSILON }) / denom)
                .clamp(0.0, 1.0)
        };
        let midf = p1f + (p2f - p1f) * frac;
        let mid = Vec3::new(
            p1.x + (p2.x - p1.x) * frac,
            p1.y + (p2.y - p1.y) * frac,
            p1.z + (p2.z - p1.z) * frac,
        );

        if !self.visit_hull(
            cn.children[side],
            p1f,
            midf,
            p1,
            mid,
            trace,
            visits,
            max_visits,
        ) {
            return false;
        }
        if self.point_contents(cn.children[side ^ 1], mid) != BSP_CONTENTS_SOLID {
            return self.visit_hull(
                cn.children[side ^ 1],
                midf,
                p2f,
                mid,
                p2,
                trace,
                visits,
                max_visits,
            );
        }
        if trace.all_solid {
            return false;
        }

        let dir = if side == 0 { 1.0 } else { -1.0 };
        let Some(pl) = self.planes.get(cn.plane_index) else {
            return false;
        };
        trace.plane_normal = pl.normal.scale(dir);
        trace.fraction = midf;
        trace.end_position = mid;
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::schmovement::{GoldSrcMovementConfig, GoldSrcMovementInput, GoldSrcMovementState, step_goldsrc_player};

    #[test]
    fn parses_real_hall_bsp_and_runs_schmovement() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../apps/world/content/hall.bsp");
        let bytes = std::fs::read(path).expect("hall.bsp should exist");
        let world = Bsp30World::parse(&bytes).expect("hall.bsp should parse cleanly");
        assert!(world.render.vertices.len() > 200);
        assert!(world.render.batches.len() > 3);
        assert!(world.render.textures.len() > 3);

        // Player standing at spawn should be grounded and able to jump & move forward
        let mut st = GoldSrcMovementState::new(world.render.spawn_origin);
        let cfg = GoldSrcMovementConfig::surf();
        st = step_goldsrc_player(
            |a, b| world.collision.trace_hull(a, b),
            st,
            GoldSrcMovementInput {
                forward: 1.0,
                side: 0.0,
                yaw: world.render.spawn_yaw,
                jump: true,
                speed_scale: 1.0,
            },
            1.0 / 60.0,
            &cfg,
        );
        assert!(!st.on_ground, "jumping from grounded spawn should lift off");
        assert!(st.velocity.z > 200.0);
        assert!(st.horizontal_speed() > 10.0);
    }
}
