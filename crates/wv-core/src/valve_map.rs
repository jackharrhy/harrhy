//! Valve 220 `.map` parser, `f64` convex brush CSG builder, `Footbag.fgd` entity
//! classification, PNG texture decoder, and `BspRenderData` / `EcsWorld` bridge.

use crate::bsp30::{Bsp30World, BspBatch, BspRenderData, BspVertex, RgbaImage};
use crate::collision::{
    CollisionMask, CollisionPlane, CollisionWorld, ConvexBrush, MapBrushCollision,
    PLAYER_HULL_MAXS, PLAYER_HULL_MINS,
};
use crate::ecs::{
    ChessBoard, EcsWorld, EntityKind, HullCollider, LightEmitter, LightKind, NetReplicated,
    PoolTable, RenderMeshRef, SkyCamera, SpawnKind, SpawnPoint, Transform, TriggerKind,
    TriggerVolume,
};
use crate::entities::chess::ChessBoardState;
use crate::entities::pool::PoolTableState;
use crate::{Aabb, UNITS_PER_METRE, Vec3};
use std::collections::HashMap;
use std::io::Cursor;

const CSG_HALF_SIZE: f64 = 131_072.0;
const PLANE_EPSILON: f64 = 1e-4;

#[derive(Clone, Copy, Debug)]
struct DVec3 {
    x: f64,
    y: f64,
    z: f64,
}

impl DVec3 {
    const fn new(x: f64, y: f64, z: f64) -> Self {
        Self { x, y, z }
    }

    fn dot(self, o: Self) -> f64 {
        self.x * o.x + self.y * o.y + self.z * o.z
    }

    fn cross(self, o: Self) -> Self {
        Self::new(
            self.y * o.z - self.z * o.y,
            self.z * o.x - self.x * o.z,
            self.x * o.y - self.y * o.x,
        )
    }

    fn sub(self, o: Self) -> Self {
        Self::new(self.x - o.x, self.y - o.y, self.z - o.z)
    }

    fn add(self, o: Self) -> Self {
        Self::new(self.x + o.x, self.y + o.y, self.z + o.z)
    }

    fn scale(self, s: f64) -> Self {
        Self::new(self.x * s, self.y * s, self.z * s)
    }

    fn len(self) -> f64 {
        self.dot(self).sqrt()
    }

    fn normalize(self) -> Option<Self> {
        let l = self.len();
        if l > 1e-9 {
            Some(self.scale(1.0 / l))
        } else {
            None
        }
    }

    fn to_vec3(self) -> Vec3 {
        Vec3::new(self.x as f32, self.y as f32, self.z as f32)
    }
}

#[derive(Clone, Debug)]
pub struct MapFaceDef {
    pub plane_points: [Vec3; 3],
    pub texture: String,
    pub u_axis: Vec3,
    pub u_offset: f32,
    pub v_axis: Vec3,
    pub v_offset: f32,
    pub rotation: f32,
    pub scale_x: f32,
    pub scale_y: f32,
}

#[derive(Clone, Debug)]
pub struct MapBrushDef {
    pub faces: Vec<MapFaceDef>,
}

#[derive(Clone, Debug)]
pub struct MapEntityDef {
    pub classname: String,
    pub properties: HashMap<String, String>,
    pub brushes: Vec<MapBrushDef>,
}

impl MapEntityDef {
    pub fn prop(&self, key: &str) -> Option<&str> {
        self.properties.get(key).map(|s| s.as_str())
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

    pub fn prop_vec3(&self, key: &str) -> Option<Vec3> {
        let s = self.prop(key)?;
        parse_vec3_str(s)
    }
}

#[derive(Clone, Debug)]
pub struct MapWorldConfig {
    pub display_name: String,
    pub default_mode: String,
    pub sky_time: f32,
    pub sky_speed: f32,
    pub sky_clouds: f32,
    pub sky_aurora: f32,
    pub sky_stars: f32,
    pub sun_yaw: f32,
    pub sun_pitch: f32,
    pub sun_energy: f32,
    pub fog_density: f32,
    pub fog_color: [f32; 3],
    pub kill_plane_z: f32,
}

impl Default for MapWorldConfig {
    fn default() -> Self {
        Self {
            display_name: String::new(),
            default_mode: "sandbox".to_string(),
            sky_time: 0.17,
            sky_speed: 0.0,
            sky_clouds: 0.56,
            sky_aurora: 0.0,
            sky_stars: 0.0,
            sun_yaw: 0.0,
            sun_pitch: -45.0,
            sun_energy: 1.25,
            fog_density: 0.0014,
            fog_color: [0.56, 0.61, 0.66],
            kill_plane_z: -9999.0,
        }
    }
}

#[derive(Clone, Debug)]
pub struct BuiltFace {
    pub texture: String,
    pub normal: Vec3,
    pub vertices: Vec<Vec3>,
    pub u_axis: Vec3,
    pub u_offset: f32,
    pub v_axis: Vec3,
    pub v_offset: f32,
    pub scale_x: f32,
    pub scale_y: f32,
    pub is_skybox: bool,
    pub is_liquid: bool,
}

#[derive(Clone, Debug)]
pub struct ParsedTrigger {
    pub center: Vec3,
    pub volume: TriggerVolume,
}

#[derive(Clone, Debug)]
pub struct ParsedLight {
    pub position: Vec3,
    pub yaw: f32,
    pub emitter: LightEmitter,
}

#[derive(Clone, Debug)]
pub struct ParsedSpawn {
    pub position: Vec3,
    pub spawn: SpawnPoint,
}

#[derive(Clone, Debug)]
pub struct ParsedSkyCamera {
    pub position: Vec3,
    pub camera: SkyCamera,
}

/// Fully parsed and CSG-built Valve 220 `.map` world.
#[derive(Clone, Debug)]
pub struct ParsedValveMap {
    pub config: MapWorldConfig,
    pub entities: Vec<MapEntityDef>,
    pub visible_faces: Vec<BuiltFace>,
    pub collision: MapBrushCollision,
    pub spawns: Vec<ParsedSpawn>,
    pub lights: Vec<ParsedLight>,
    pub triggers: Vec<ParsedTrigger>,
    pub sky_camera: Option<ParsedSkyCamera>,
    pub world_bounds: Option<Aabb>,
    pub spawn_origin: Vec3,
    pub spawn_yaw: f32,
    pub used_fallback_spawn: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum EntityBrushRole {
    WorldSolid,
    Illusionary,
    ClipAll,
    PlayerClip,
    BagClip,
    Skybox,
    Trigger,
}

fn classify_solid_entity(classname: &str) -> EntityBrushRole {
    match classname.to_ascii_lowercase().as_str() {
        "func_illusionary" => EntityBrushRole::Illusionary,
        "func_clip" => EntityBrushRole::ClipAll,
        "func_playerclip" => EntityBrushRole::PlayerClip,
        "func_bagclip" => EntityBrushRole::BagClip,
        "func_skybox" => EntityBrushRole::Skybox,
        c if c.starts_with("trigger_") => EntityBrushRole::Trigger,
        _ => EntityBrushRole::WorldSolid,
    }
}

/// Returns `(visible, collision_mask)` for a face texture name.
fn classify_tool_texture(tex: &str) -> (bool, Option<CollisionMask>) {
    let base = tex
        .trim()
        .rsplit('/')
        .next()
        .unwrap_or(tex)
        .to_ascii_lowercase();
    match base.as_str() {
        "clip" => (false, Some(CollisionMask::ALL)),
        "playerclip" => (false, Some(CollisionMask::PLAYER)),
        "bagclip" => (false, Some(CollisionMask::BAG)),
        "skip" | "origin" | "trigger" | "aaatrigger" | "hint" | "skybox" | "null" | "bevel" => {
            (false, Some(CollisionMask::NONE))
        }
        _ => (true, None),
    }
}

fn is_liquid_texture(tex: &str) -> bool {
    let lower = tex.to_ascii_lowercase();
    lower.starts_with('!') || lower.starts_with('*') || lower.contains("water") || lower.contains("lava")
}

#[derive(Clone, Debug)]
enum Token {
    LBrace,
    RBrace,
    LParen,
    RParen,
    LBracket,
    RBracket,
    Quoted(String),
    Word(String),
}

fn tokenize_map(src: &str) -> Result<Vec<Token>, String> {
    let mut tokens = Vec::with_capacity(src.len() / 8);
    let bytes = src.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'/' {
            i += 2;
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        match b {
            b'{' => {
                tokens.push(Token::LBrace);
                i += 1;
            }
            b'}' => {
                tokens.push(Token::RBrace);
                i += 1;
            }
            b'(' => {
                tokens.push(Token::LParen);
                i += 1;
            }
            b')' => {
                tokens.push(Token::RParen);
                i += 1;
            }
            b'[' => {
                tokens.push(Token::LBracket);
                i += 1;
            }
            b']' => {
                tokens.push(Token::RBracket);
                i += 1;
            }
            b'"' => {
                i += 1;
                let start = i;
                while i < bytes.len() && bytes[i] != b'"' {
                    i += 1;
                }
                if i >= bytes.len() {
                    return Err("unterminated string literal in .map".to_string());
                }
                let s = std::str::from_utf8(&bytes[start..i])
                    .map_err(|e| format!("invalid UTF-8 in .map string: {e}"))?;
                tokens.push(Token::Quoted(s.to_string()));
                i += 1;
            }
            _ => {
                let start = i;
                while i < bytes.len() {
                    let c = bytes[i];
                    if c.is_ascii_whitespace()
                        || matches!(c, b'{' | b'}' | b'(' | b')' | b'[' | b']' | b'"')
                    {
                        break;
                    }
                    i += 1;
                }
                let s = std::str::from_utf8(&bytes[start..i])
                    .map_err(|e| format!("invalid UTF-8 in .map token: {e}"))?;
                tokens.push(Token::Word(s.to_string()));
            }
        }
    }
    Ok(tokens)
}

struct TokenCursor<'a> {
    tokens: &'a [Token],
    pos: usize,
}

impl<'a> TokenCursor<'a> {
    fn peek(&self) -> Option<&'a Token> {
        self.tokens.get(self.pos)
    }

    fn next(&mut self) -> Option<&'a Token> {
        let t = self.tokens.get(self.pos)?;
        self.pos += 1;
        Some(t)
    }

    fn expect_f32(&mut self, what: &str) -> Result<f32, String> {
        match self.next() {
            Some(Token::Word(s)) | Some(Token::Quoted(s)) => {
                let v = s
                    .parse::<f32>()
                    .map_err(|e| format!("expected float for {what}, got `{s}`: {e}"))?;
                if !v.is_finite() {
                    return Err(format!("expected finite float for {what}, got `{s}`"));
                }
                Ok(v)
            }
            other => Err(format!("expected float for {what}, got {other:?}")),
        }
    }

    fn expect_text(&mut self, what: &str) -> Result<String, String> {
        match self.next() {
            Some(Token::Word(s)) | Some(Token::Quoted(s)) => Ok(s.clone()),
            other => Err(format!("expected text for {what}, got {other:?}")),
        }
    }

    fn expect_point(&mut self) -> Result<Vec3, String> {
        match self.next() {
            Some(Token::LParen) => {}
            other => return Err(format!("expected `(`, got {other:?}")),
        }
        let x = self.expect_f32("point.x")?;
        let y = self.expect_f32("point.y")?;
        let z = self.expect_f32("point.z")?;
        match self.next() {
            Some(Token::RParen) => {}
            other => return Err(format!("expected `)`, got {other:?}")),
        }
        Ok(Vec3::new(x, y, z))
    }

    fn expect_axis(&mut self) -> Result<(Vec3, f32), String> {
        match self.next() {
            Some(Token::LBracket) => {}
            other => return Err(format!("expected `[`, got {other:?}")),
        }
        let x = self.expect_f32("axis.x")?;
        let y = self.expect_f32("axis.y")?;
        let z = self.expect_f32("axis.z")?;
        let off = self.expect_f32("axis.offset")?;
        match self.next() {
            Some(Token::RBracket) => {}
            other => return Err(format!("expected `]`, got {other:?}")),
        }
        Ok((Vec3::new(x, y, z), off))
    }
}

fn parse_entities(src: &str) -> Result<Vec<MapEntityDef>, String> {
    let tokens = tokenize_map(src)?;
    let mut cur = TokenCursor {
        tokens: &tokens,
        pos: 0,
    };
    let mut entities = Vec::new();
    while let Some(tok) = cur.peek() {
        match tok {
            Token::LBrace => {
                cur.next();
                entities.push(parse_entity(&mut cur)?);
            }
            other => {
                return Err(format!("unexpected top-level token in .map: {other:?}"));
            }
        }
    }
    if entities.is_empty() {
        return Err(".map file contains no entities".to_string());
    }
    Ok(entities)
}

fn parse_entity(cur: &mut TokenCursor<'_>) -> Result<MapEntityDef, String> {
    let mut properties = HashMap::new();
    let mut brushes = Vec::new();
    loop {
        match cur.peek() {
            Some(Token::RBrace) => {
                cur.next();
                break;
            }
            Some(Token::LBrace) => {
                cur.next();
                brushes.push(parse_brush(cur)?);
            }
            Some(Token::Quoted(_)) | Some(Token::Word(_)) => {
                let k = cur.expect_text("entity key")?;
                let v = cur.expect_text("entity value")?;
                properties.insert(k, v);
            }
            None => return Err("unexpected EOF inside entity".to_string()),
            Some(other) => return Err(format!("unexpected token inside entity: {other:?}")),
        }
    }
    let classname = properties
        .get("classname")
        .cloned()
        .unwrap_or_else(|| "worldspawn".to_string());
    Ok(MapEntityDef {
        classname,
        properties,
        brushes,
    })
}

fn parse_brush(cur: &mut TokenCursor<'_>) -> Result<MapBrushDef, String> {
    let mut faces = Vec::new();
    loop {
        match cur.peek() {
            Some(Token::RBrace) => {
                cur.next();
                break;
            }
            Some(Token::LParen) => {
                let p0 = cur.expect_point()?;
                let p1 = cur.expect_point()?;
                let p2 = cur.expect_point()?;
                let texture = cur.expect_text("face texture")?;

                let is_valve220 = matches!(cur.peek(), Some(Token::LBracket));
                let (mut u_axis, u_offset, mut v_axis, v_offset) = if is_valve220 {
                    let (ua, uo) = cur.expect_axis()?;
                    let (va, vo) = cur.expect_axis()?;
                    (ua, uo, va, vo)
                } else {
                    // Standard Quake 1 fallback axes
                    let uo = cur.expect_f32("quake u_off")?;
                    let vo = cur.expect_f32("quake v_off")?;
                    let n = (p2 - p0).cross(p1 - p0).normalize();
                    let (ua, va) = if n.z.abs() > 0.7 {
                        (Vec3::new(1.0, 0.0, 0.0), Vec3::new(0.0, -1.0, 0.0))
                    } else if n.x.abs() > 0.7 {
                        (Vec3::new(0.0, 1.0, 0.0), Vec3::new(0.0, 0.0, -1.0))
                    } else {
                        (Vec3::new(1.0, 0.0, 0.0), Vec3::new(0.0, 0.0, -1.0))
                    };
                    (ua, uo, va, vo)
                };

                let rotation = cur.expect_f32("rotation")?;
                let scale_x = cur.expect_f32("scale_x")?;
                let scale_y = cur.expect_f32("scale_y")?;

                if !is_valve220 && rotation.abs() > 1e-6 {
                    let (sin_r, cos_r) = rotation.to_radians().sin_cos();
                    let ua = u_axis;
                    let va = v_axis;
                    u_axis = Vec3::new(
                        ua.x * cos_r - va.x * sin_r,
                        ua.y * cos_r - va.y * sin_r,
                        ua.z * cos_r - va.z * sin_r,
                    );
                    v_axis = Vec3::new(
                        ua.x * sin_r + va.x * cos_r,
                        ua.y * sin_r + va.y * cos_r,
                        ua.z * sin_r + va.z * cos_r,
                    );
                }

                faces.push(MapFaceDef {
                    plane_points: [p0, p1, p2],
                    texture,
                    u_axis,
                    u_offset,
                    v_axis,
                    v_offset,
                    rotation,
                    scale_x,
                    scale_y,
                });
            }
            None => return Err("unexpected EOF inside brush".to_string()),
            Some(other) => return Err(format!("unexpected token inside brush: {other:?}")),
        }
    }
    Ok(MapBrushDef { faces })
}

#[derive(Clone, Copy)]
struct BrushPlane64 {
    normal: DVec3,
    dist: f64,
}

fn plane_from_points_f64(pts: [Vec3; 3]) -> Option<BrushPlane64> {
    let p0 = DVec3::new(pts[0].x as f64, pts[0].y as f64, pts[0].z as f64);
    let p1 = DVec3::new(pts[1].x as f64, pts[1].y as f64, pts[1].z as f64);
    let p2 = DVec3::new(pts[2].x as f64, pts[2].y as f64, pts[2].z as f64);
    let normal = p2.sub(p0).cross(p1.sub(p0)).normalize()?;
    let dist = normal.dot(p0);
    Some(BrushPlane64 { normal, dist })
}

fn base_quad_for_plane(plane: BrushPlane64) -> Vec<DVec3> {
    let helper = if plane.normal.z.abs() < 0.9 {
        DVec3::new(0.0, 0.0, 1.0)
    } else {
        DVec3::new(0.0, 1.0, 0.0)
    };
    let tangent = helper
        .cross(plane.normal)
        .normalize()
        .unwrap_or(DVec3::new(1.0, 0.0, 0.0));
    let bitangent = plane.normal.cross(tangent);
    let center = plane.normal.scale(plane.dist);
    let r = CSG_HALF_SIZE;
    vec![
        center.sub(tangent.scale(r)).sub(bitangent.scale(r)),
        center.add(tangent.scale(r)).sub(bitangent.scale(r)),
        center.add(tangent.scale(r)).add(bitangent.scale(r)),
        center.sub(tangent.scale(r)).add(bitangent.scale(r)),
    ]
}

fn clip_polygon_to_halfspace(poly: &[DVec3], plane: BrushPlane64) -> Vec<DVec3> {
    if poly.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::with_capacity(poly.len() + 2);
    let count = poly.len();
    for i in 0..count {
        let a = poly[i];
        let b = poly[(i + 1) % count];
        let da = plane.normal.dot(a) - plane.dist;
        let db = plane.normal.dot(b) - plane.dist;
        let a_in = da <= PLANE_EPSILON;
        let b_in = db <= PLANE_EPSILON;
        if a_in {
            out.push(a);
            if !b_in {
                let denom = da - db;
                if denom.abs() > 1e-12 {
                    let t = (da / denom).clamp(0.0, 1.0);
                    out.push(a.add(b.sub(a).scale(t)));
                }
            }
        } else if b_in {
            let denom = da - db;
            if denom.abs() > 1e-12 {
                let t = (da / denom).clamp(0.0, 1.0);
                out.push(a.add(b.sub(a).scale(t)));
            }
        }
    }
    // Deduplicate near-identical consecutive points
    let mut cleaned: Vec<DVec3> = Vec::with_capacity(out.len());
    for p in out {
        let dup = cleaned
            .last()
            .is_some_and(|prev| prev.sub(p).len() < 1e-4);
        if !dup {
            cleaned.push(p);
        }
    }
    if cleaned.len() >= 2
        && cleaned
            .first()
            .zip(cleaned.last())
            .is_some_and(|(a, b)| a.sub(*b).len() < 1e-4)
    {
        cleaned.pop();
    }
    cleaned
}

fn build_brush_csg(brush: &MapBrushDef) -> Option<(Vec<BuiltFace>, Vec<CollisionPlane>, Aabb)> {
    let mut face_planes: Vec<(usize, BrushPlane64)> = Vec::with_capacity(brush.faces.len());
    for (idx, face) in brush.faces.iter().enumerate() {
        if let Some(pl) = plane_from_points_f64(face.plane_points) {
            face_planes.push((idx, pl));
        }
    }
    if face_planes.len() < 4 {
        return None;
    }

    let mut built_faces = Vec::with_capacity(face_planes.len());
    let mut col_planes = Vec::with_capacity(face_planes.len() + 6);
    let mut min_pt = DVec3::new(f64::INFINITY, f64::INFINITY, f64::INFINITY);
    let mut max_pt = DVec3::new(f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);

    for (pos_i, (face_idx, pl_i)) in face_planes.iter().enumerate() {
        col_planes.push(CollisionPlane {
            normal: pl_i.normal.to_vec3(),
            dist: pl_i.dist as f32,
        });

        let mut poly = base_quad_for_plane(*pl_i);
        for (pos_j, (_, pl_j)) in face_planes.iter().enumerate() {
            if pos_i == pos_j {
                continue;
            }
            // Skip identical coplanar duplicate; keep the earlier one
            if pl_i.normal.dot(pl_j.normal) > 0.99999 && (pl_i.dist - pl_j.dist).abs() < 1e-4 {
                if pos_j < pos_i {
                    poly.clear();
                    break;
                }
                continue;
            }
            poly = clip_polygon_to_halfspace(&poly, *pl_j);
            if poly.len() < 3 {
                break;
            }
        }
        if poly.len() < 3 {
            continue;
        }

        for p in &poly {
            min_pt.x = min_pt.x.min(p.x);
            min_pt.y = min_pt.y.min(p.y);
            min_pt.z = min_pt.z.min(p.z);
            max_pt.x = max_pt.x.max(p.x);
            max_pt.y = max_pt.y.max(p.y);
            max_pt.z = max_pt.z.max(p.z);
        }

        let face = &brush.faces[*face_idx];
        built_faces.push(BuiltFace {
            texture: face.texture.clone(),
            normal: pl_i.normal.to_vec3(),
            vertices: poly.into_iter().map(DVec3::to_vec3).collect(),
            u_axis: face.u_axis,
            u_offset: face.u_offset,
            v_axis: face.v_axis,
            v_offset: face.v_offset,
            scale_x: face.scale_x,
            scale_y: face.scale_y,
            is_skybox: false,
            is_liquid: is_liquid_texture(&face.texture),
        });
    }

    if built_faces.is_empty() || !min_pt.x.is_finite() || !max_pt.x.is_finite() {
        return None;
    }

    let bounds = Aabb {
        min: min_pt.to_vec3(),
        max: max_pt.to_vec3(),
    };
    Some((built_faces, col_planes, bounds))
}

fn parse_vec3_str(s: &str) -> Option<Vec3> {
    let mut it = s
        .split_whitespace()
        .filter_map(|t| t.parse::<f32>().ok().filter(|v| v.is_finite()));
    let x = it.next()?;
    let y = it.next()?;
    let z = it.next()?;
    Some(Vec3::new(x, y, z))
}

fn parse_color255(s: &str, default: [f32; 3]) -> [f32; 3] {
    if let Some(v) = parse_vec3_str(s) {
        [
            (v.x / 255.0).clamp(0.0, 1.0),
            (v.y / 255.0).clamp(0.0, 1.0),
            (v.z / 255.0).clamp(0.0, 1.0),
        ]
    } else {
        default
    }
}

fn godot_dir_to_zup(v: Vec3) -> Vec3 {
    // Footbag.fgd stores Godot `(gx, gy, gz)` where `id_to_opengl(x, y, z) = (y, z, x)`.
    // Inverse mapping to Z-up Quake space is `(gz, gx, gy)`.
    Vec3::new(v.z, v.x, v.y).normalize()
}

fn union_aabb(a: Option<Aabb>, b: Aabb) -> Aabb {
    match a {
        None => b,
        Some(prev) => Aabb {
            min: Vec3::new(
                prev.min.x.min(b.min.x),
                prev.min.y.min(b.min.y),
                prev.min.z.min(b.min.z),
            ),
            max: Vec3::new(
                prev.max.x.max(b.max.x),
                prev.max.y.max(b.max.y),
                prev.max.z.max(b.max.z),
            ),
        },
    }
}

fn snap_player_spawn(collision: &MapBrushCollision, raw: Vec3) -> Vec3 {
    let probe_start = Vec3::new(raw.x, raw.y, raw.z - PLAYER_HULL_MINS.z + 2.0);
    let probe_end = Vec3::new(raw.x, raw.y, raw.z - PLAYER_HULL_MINS.z - 72.0);
    let trace = collision.trace_hull(
        probe_start,
        probe_end,
        PLAYER_HULL_MINS,
        PLAYER_HULL_MAXS,
        CollisionMask::PLAYER,
    );
    if !trace.start_solid && !trace.all_solid && trace.fraction < 1.0 {
        trace.end_position
    } else {
        Vec3::new(raw.x, raw.y, raw.z - PLAYER_HULL_MINS.z)
    }
}

impl ParsedValveMap {
    pub fn parse(src: &str) -> Result<Self, String> {
        let entities = parse_entities(src)?;
        let mut config = MapWorldConfig::default();
        let mut visible_faces = Vec::new();
        let mut collision_brushes = Vec::new();
        let mut spawns = Vec::new();
        let mut lights = Vec::new();
        let mut triggers = Vec::new();
        let mut sky_camera = None;
        let mut world_bounds: Option<Aabb> = None;

        for ent in &entities {
            if ent.classname.eq_ignore_ascii_case("worldspawn") {
                if let Some(name) = ent.prop("display_name")
                    && !name.is_empty()
                {
                    config.display_name = name.to_string();
                }
                if let Some(mode) = ent.prop("default_mode")
                    && !mode.is_empty()
                {
                    config.default_mode = mode.to_string();
                }
                let sky_time = ent.prop_f32("sky_time", -1.0);
                if sky_time >= 0.0 {
                    config.sky_time = sky_time;
                }
                let sky_speed = ent.prop_f32("sky_speed", -1.0);
                if sky_speed >= 0.0 {
                    config.sky_speed = sky_speed;
                }
                let sky_clouds = ent.prop_f32("sky_clouds", -1.0);
                if sky_clouds >= 0.0 {
                    config.sky_clouds = sky_clouds;
                }
                let sky_aurora = ent.prop_f32("sky_aurora", -1.0);
                if sky_aurora >= 0.0 {
                    config.sky_aurora = sky_aurora;
                }
                let sky_stars = ent.prop_f32("sky_stars", -1.0);
                if sky_stars >= 0.0 {
                    config.sky_stars = sky_stars;
                }
                let sun_yaw = ent.prop_f32("sun_yaw", -999.0);
                if sun_yaw > -900.0 {
                    config.sun_yaw = sun_yaw;
                }
                let sun_pitch = ent.prop_f32("sun_pitch", -999.0);
                if sun_pitch > -900.0 {
                    config.sun_pitch = sun_pitch;
                }
                let sun_energy = ent.prop_f32("sun_energy", -1.0);
                if sun_energy >= 0.0 {
                    config.sun_energy = sun_energy;
                }
                let fog_density = ent.prop_f32("fog_density", -1.0);
                if fog_density >= 0.0 {
                    config.fog_density = fog_density;
                }
                if let Some(fc) = ent.prop("fog_color") {
                    let c = parse_color255(fc, [0.0, 0.0, 0.0]);
                    if c != [0.0, 0.0, 0.0] {
                        config.fog_color = c;
                    }
                }
                let kp = ent.prop_f32("kill_plane_y", -9999.0);
                if kp > -9990.0 {
                    config.kill_plane_z = kp * UNITS_PER_METRE;
                }
            }

            if !ent.brushes.is_empty() {
                let role = classify_solid_entity(&ent.classname);
                let mut trigger_bounds: Option<Aabb> = None;

                for brush in &ent.brushes {
                    let Some((faces, planes, bounds)) = build_brush_csg(brush) else {
                        continue;
                    };

                    if role != EntityBrushRole::Skybox {
                        world_bounds = Some(union_aabb(world_bounds, bounds));
                    }

                    if role == EntityBrushRole::Trigger {
                        trigger_bounds = Some(union_aabb(trigger_bounds, bounds));
                        continue;
                    }

                    let mut brush_mask = match role {
                        EntityBrushRole::WorldSolid | EntityBrushRole::ClipAll => {
                            CollisionMask::ALL
                        }
                        EntityBrushRole::PlayerClip => CollisionMask::PLAYER,
                        EntityBrushRole::BagClip => CollisionMask::BAG,
                        EntityBrushRole::Illusionary | EntityBrushRole::Skybox => {
                            CollisionMask::NONE
                        }
                        EntityBrushRole::Trigger => CollisionMask::NONE,
                    };

                    let mut has_normal_face = false;
                    let mut all_none_tool = true;
                    let mut clip_override: Option<CollisionMask> = None;
                    for mut face in faces {
                        let (tex_visible, tex_mask) = classify_tool_texture(&face.texture);
                        match tex_mask {
                            None => {
                                has_normal_face = true;
                                all_none_tool = false;
                            }
                            Some(m) if m == CollisionMask::NONE => {}
                            Some(m) => {
                                all_none_tool = false;
                                clip_override = Some(match clip_override {
                                    Some(prev) => prev | m,
                                    None => m,
                                });
                            }
                        }
                        let entity_visible = matches!(
                            role,
                            EntityBrushRole::WorldSolid
                                | EntityBrushRole::Illusionary
                                | EntityBrushRole::Skybox
                        );
                        if entity_visible && tex_visible {
                            face.is_skybox = role == EntityBrushRole::Skybox;
                            visible_faces.push(face);
                        }
                    }
                    // Never let tool-texture heuristics override explicit non-world entity roles.
                    if role == EntityBrushRole::WorldSolid {
                        if all_none_tool {
                            brush_mask = CollisionMask::NONE;
                        } else if !has_normal_face
                            && let Some(m) = clip_override
                        {
                            brush_mask = m;
                        }
                    }
                    if brush_mask != CollisionMask::NONE {
                        collision_brushes.push(ConvexBrush::from_planes(
                            planes,
                            bounds,
                            brush_mask,
                        ));
                    }
                }

                if role == EntityBrushRole::Trigger
                    && let Some(tb) = trigger_bounds
                {
                    let center = Vec3::new(
                        (tb.min.x + tb.max.x) * 0.5,
                        (tb.min.y + tb.max.y) * 0.5,
                        (tb.min.z + tb.max.z) * 0.5,
                    );
                    let mins = tb.min - center;
                    let maxs = tb.max - center;
                    let kind = match ent.classname.to_ascii_lowercase().as_str() {
                        "trigger_portal" => TriggerKind::Portal {
                            label: ent.prop("portal_label").unwrap_or("PORTAL").to_string(),
                            target_map: ent.prop("target_map").unwrap_or("arena_test").to_string(),
                            target_mode: ent.prop("target_mode").unwrap_or("sandbox").to_string(),
                            target_role: ent.prop("target_role").unwrap_or("arena").to_string(),
                            show_label: ent.prop_i32("show_label", 1) != 0,
                        },
                        "trigger_push" => {
                            let raw_dir = ent
                                .prop_vec3("push_dir")
                                .unwrap_or(Vec3::new(0.0, 1.0, 0.0));
                            TriggerKind::Push {
                                dir: godot_dir_to_zup(raw_dir),
                                speed: ent.prop_f32("push_speed", 14.0) * UNITS_PER_METRE,
                                is_wind: ent
                                    .prop("push_mode")
                                    .is_some_and(|m| m.eq_ignore_ascii_case("wind")),
                                affect_bags: ent.prop_i32("affect_bags", 1) != 0,
                            }
                        }
                        "trigger_teleport" => TriggerKind::Teleport {
                            target: ent.prop("target").unwrap_or("").to_string(),
                            keep_velocity: ent.prop_i32("keep_velocity", 1) != 0,
                        },
                        "trigger_hurt" => TriggerKind::Hurt {
                            damage: ent.prop_f32("damage", 100.0),
                            respawn_only: ent.prop_i32("respawn_only", 1) != 0,
                        },
                        _ => continue,
                    };
                    triggers.push(ParsedTrigger {
                        center,
                        volume: TriggerVolume { mins, maxs, kind },
                    });
                }
                continue;
            }

            // Point entities
            let origin = ent.prop_vec3("origin").unwrap_or(Vec3::ZERO);
            let yaw_deg = ent.prop_f32("angle", 0.0);
            let yaw = yaw_deg.to_radians();

            match ent.classname.to_ascii_lowercase().as_str() {
                "info_player_start" => spawns.push(ParsedSpawn {
                    position: origin,
                    spawn: SpawnPoint {
                        kind: SpawnKind::Player,
                        yaw,
                    },
                }),
                "info_bot_start" => spawns.push(ParsedSpawn {
                    position: origin,
                    spawn: SpawnPoint {
                        kind: SpawnKind::Bot,
                        yaw,
                    },
                }),
                "footbag_spawn" => spawns.push(ParsedSpawn {
                    position: origin,
                    spawn: SpawnPoint {
                        kind: SpawnKind::Footbag,
                        yaw,
                    },
                }),
                "bot_surf_launch" => spawns.push(ParsedSpawn {
                    position: origin,
                    spawn: SpawnPoint {
                        kind: SpawnKind::SurfLaunch,
                        yaw,
                    },
                }),
                "bot_surf_waypoint" => spawns.push(ParsedSpawn {
                    position: origin,
                    spawn: SpawnPoint {
                        kind: SpawnKind::SurfWaypoint,
                        yaw,
                    },
                }),
                "info_teleport_destination" => spawns.push(ParsedSpawn {
                    position: origin,
                    spawn: SpawnPoint {
                        kind: SpawnKind::TeleportDestination {
                            targetname: ent.prop("targetname").unwrap_or("").to_string(),
                        },
                        yaw,
                    },
                }),
                "portal_trigger" => {
                    let r = ent.prop_f32("trigger_radius", 2.0) * UNITS_PER_METRE;
                    triggers.push(ParsedTrigger {
                        center: origin,
                        volume: TriggerVolume {
                            mins: Vec3::new(-r, -r, 0.0),
                            maxs: Vec3::new(r, r, 96.0),
                            kind: TriggerKind::Portal {
                                label: ent.prop("portal_label").unwrap_or("PORTAL").to_string(),
                                target_map: ent
                                    .prop("target_map")
                                    .unwrap_or("arena_test")
                                    .to_string(),
                                target_mode: ent
                                    .prop("target_mode")
                                    .unwrap_or("sandbox")
                                    .to_string(),
                                target_role: ent.prop("target_role").unwrap_or("arena").to_string(),
                                show_label: true,
                            },
                        },
                    });
                }
                "light_omni" | "light" => {
                    let color = ent
                        .prop("light_color")
                        .map(|s| parse_color255(s, [1.0, 0.94, 0.84]))
                        .unwrap_or([1.0, 0.94, 0.84]);
                    let energy = ent.prop_f32("light_energy", 2.0);
                    let range = ent.prop_f32("omni_range", 12.0) * UNITS_PER_METRE;
                    lights.push(ParsedLight {
                        position: origin,
                        yaw,
                        emitter: LightEmitter {
                            kind: LightKind::Omni,
                            color,
                            energy,
                            range,
                            spot_angle_deg: 360.0,
                            shadow_enabled: ent.prop_i32("shadow_enabled", 0) != 0,
                        },
                    });
                }
                "light_spot" => {
                    let color = ent
                        .prop("light_color")
                        .map(|s| parse_color255(s, [1.0, 0.94, 0.84]))
                        .unwrap_or([1.0, 0.94, 0.84]);
                    lights.push(ParsedLight {
                        position: origin,
                        yaw,
                        emitter: LightEmitter {
                            kind: LightKind::Spot,
                            color,
                            energy: ent.prop_f32("light_energy", 3.0),
                            range: ent.prop_f32("spot_range", 18.0) * UNITS_PER_METRE,
                            spot_angle_deg: ent.prop_f32("spot_angle", 42.0),
                            shadow_enabled: ent.prop_i32("shadow_enabled", 0) != 0,
                        },
                    });
                }
                "sky_camera" => {
                    let tint = ent
                        .prop("horizon_tint")
                        .map(|s| parse_color255(s, [0.0, 0.0, 0.0]))
                        .unwrap_or([0.0, 0.0, 0.0]);
                    sky_camera = Some(ParsedSkyCamera {
                        position: origin,
                        camera: SkyCamera {
                            horizon_style: ent.prop("horizon_style").unwrap_or("none").to_string(),
                            horizon_yaw: ent.prop_f32("horizon_yaw", 0.0),
                            horizon_y_offset: ent.prop_f32("horizon_y_offset", 0.0),
                            horizon_tint: tint,
                            sky_scale: ent.prop_f32("sky_scale", 16.0),
                            follow_parallax: ent.prop_i32("follow_parallax", 1) != 0,
                        },
                    });
                }
                _ => {}
            }
        }

        if config.kill_plane_z <= -9990.0
            && let Some(wb) = world_bounds
        {
            config.kill_plane_z = wb.min.z - 40.0 * UNITS_PER_METRE;
        }

        let collision = MapBrushCollision {
            brushes: collision_brushes,
        };

        let first_player_spawn = spawns
            .iter()
            .find(|s| matches!(s.spawn.kind, SpawnKind::Player))
            .cloned();

        let (spawn_origin, spawn_yaw, used_fallback_spawn) = if let Some(sp) = first_player_spawn {
            (snap_player_spawn(&collision, sp.position), sp.spawn.yaw, false)
        } else {
            // Fallback for maps without `info_player_start` that rely on scene defaults.
            let candidate = Vec3::new(0.0, 256.0, 1.6);
            let fallback_pos = snap_player_spawn(&collision, candidate);
            spawns.push(ParsedSpawn {
                position: Vec3::new(fallback_pos.x, fallback_pos.y, fallback_pos.z + PLAYER_HULL_MINS.z),
                spawn: SpawnPoint {
                    kind: SpawnKind::Player,
                    yaw: 0.0,
                },
            });
            (fallback_pos, 0.0, true)
        };

        if !spawns
            .iter()
            .any(|s| matches!(s.spawn.kind, SpawnKind::Footbag))
        {
            let bag_pos = if used_fallback_spawn {
                Vec3::new(-70.0, 40.0, 24.0)
            } else {
                Vec3::new(
                    spawn_origin.x + 64.0 * spawn_yaw.cos(),
                    spawn_origin.y + 64.0 * spawn_yaw.sin(),
                    spawn_origin.z,
                )
            };
            spawns.push(ParsedSpawn {
                position: bag_pos,
                spawn: SpawnPoint {
                    kind: SpawnKind::Footbag,
                    yaw: 0.0,
                },
            });
        }

        Ok(Self {
            config,
            entities,
            visible_faces,
            collision,
            spawns,
            lights,
            triggers,
            sky_camera,
            world_bounds,
            spawn_origin,
            spawn_yaw,
            used_fallback_spawn,
        })
    }

    pub fn into_collision_world(self) -> CollisionWorld {
        CollisionWorld::Map(self.collision)
    }

    pub fn collision_world(&self) -> CollisionWorld {
        CollisionWorld::Map(self.collision.clone())
    }

    /// Populates `EcsWorld` with spawns, lights, sky camera, triggers, and footbags from this map.
    /// Pass `32.0` (`wv_core::UNITS_PER_METRE`) for Footbag `.map` levels.
    pub fn populate_ecs(&self, ecs: &mut EcsWorld, units_per_metre: f32) {
        let upm = units_per_metre.max(1.0);
        ecs.units_per_metre = upm;
        for sp in &self.spawns {
            match sp.spawn.kind {
                SpawnKind::Footbag => {
                    ecs.spawn_by_kind(EntityKind::Footbag, sp.position, sp.spawn.yaw);
                }
                _ => {
                    ecs.world
                        .spawn((Transform::from_pos_yaw(sp.position, sp.spawn.yaw), sp.spawn.clone()));
                }
            }
        }
        for l in &self.lights {
            ecs.world
                .spawn((Transform::from_pos_yaw(l.position, l.yaw), l.emitter));
        }
        if let Some(sc) = &self.sky_camera {
            ecs.world
                .spawn((Transform::from_pos(sc.position), sc.camera.clone()));
        }
        for tr in &self.triggers {
            ecs.world
                .spawn((Transform::from_pos(tr.center), tr.volume.clone()));
        }
    }

    /// Converts parsed visible `.map` geometry into `BspRenderData` for `wv-render::BspRenderer`
    /// using supplied decoded textures (falling back to 32x32 checkerboards for any missing names).
    pub fn to_bsp_render_data(&self, supplied_textures: Vec<RgbaImage>) -> BspRenderData {
        let mut textures = supplied_textures;
        let mut tex_lookup: HashMap<String, usize> = HashMap::new();
        for (i, t) in textures.iter().enumerate() {
            let norm = normalize_tex_key(&t.name);
            tex_lookup.insert(norm, i);
        }

        let mut per_tex: Vec<(bool, bool, Vec<BspVertex>, Vec<u32>)> = textures
            .iter()
            .map(|t| (false, is_liquid_texture(&t.name), Vec::new(), Vec::new()))
            .collect();

        for face in &self.visible_faces {
            if face.is_skybox || face.vertices.len() < 3 {
                continue;
            }
            let key = normalize_tex_key(&face.texture);
            let tex_idx = if let Some(&idx) = tex_lookup.get(&key) {
                idx
            } else {
                let idx = textures.len();
                textures.push(fallback_checker_texture(&face.texture, idx));
                per_tex.push((false, face.is_liquid, Vec::new(), Vec::new()));
                tex_lookup.insert(key, idx);
                idx
            };

            let tex = &textures[tex_idx];
            let tw = tex.width.max(1) as f32;
            let th = tex.height.max(1) as f32;
            let sx = if face.scale_x.abs() < 1e-6 {
                1.0
            } else {
                face.scale_x
            };
            let sy = if face.scale_y.abs() < 1e-6 {
                1.0
            } else {
                face.scale_y
            };

            let (_, _, verts, idxs) = &mut per_tex[tex_idx];
            let base_v = verts.len() as u32;
            for &p in &face.vertices {
                let u = (p.dot(face.u_axis) / sx + face.u_offset) / tw;
                let v = (p.dot(face.v_axis) / sy + face.v_offset) / th;
                verts.push(BspVertex {
                    pos: p.to_array(),
                    normal: face.normal.to_array(),
                    uv: [u, v],
                    lm_uv: [0.5, 0.5],
                });
            }
            for i in 1..(face.vertices.len() as u32 - 1) {
                idxs.push(base_v);
                idxs.push(base_v + i);
                idxs.push(base_v + i + 1);
            }
        }

        let mut all_verts = Vec::new();
        let mut all_indices = Vec::new();
        let mut batches = Vec::new();

        for (tex_idx, (is_sky, is_liquid, verts, idxs)) in per_tex.into_iter().enumerate() {
            if idxs.is_empty() {
                continue;
            }
            let v_off = all_verts.len() as u32;
            let i_start = all_indices.len() as u32;
            all_verts.extend(verts);
            all_indices.extend(idxs.into_iter().map(|i| i + v_off));
            batches.push(BspBatch {
                texture_index: tex_idx,
                index_start: i_start,
                index_count: (all_indices.len() as u32) - i_start,
                is_sky,
                is_liquid,
            });
        }

        if textures.is_empty() {
            textures.push(fallback_checker_texture("default", 0));
        }

        // Uniform 160 sRGB fullbright lightmap for unbaked `.map`s (aligned with bsp30.rs).
        let lightmap = RgbaImage {
            name: "map_fullbright_lightmap".to_string(),
            width: 4,
            height: 4,
            data: [160u8, 160, 160, 255].repeat(16),
        };

        BspRenderData {
            vertices: all_verts,
            indices: all_indices,
            batches,
            textures,
            lightmap,
            spawn_origin: self.spawn_origin,
            spawn_yaw: self.spawn_yaw,
        }
    }
}

/// Populates `EcsWorld` from a compiled GoldSrc `.bsp`30 world (`entities` lump + spawn).
/// Pass `60.0` for `hall.bsp`/`surf.bsp`/`systems-garden.bsp`, `32.0` for standard GoldSrc maps.
pub fn populate_ecs_from_bsp(bsp: &Bsp30World, ecs: &mut EcsWorld, units_per_metre: f32) {
    let upm = units_per_metre.max(1.0);
    ecs.units_per_metre = upm;

    let mut has_player_spawn = false;
    for ent in &bsp.entities {
        let origin = ent.prop_vec3("origin").unwrap_or(Vec3::ZERO);
        let yaw = ent.prop_f32("angle", 0.0).to_radians();
        match ent.classname.to_ascii_lowercase().as_str() {
            "info_player_start" => {
                let pos = if !has_player_spawn {
                    bsp.render.spawn_origin
                } else {
                    origin
                };
                has_player_spawn = true;
                ecs.world.spawn((
                    Transform::from_pos_yaw(pos, yaw),
                    SpawnPoint {
                        kind: SpawnKind::Player,
                        yaw,
                    },
                ));
            }
            "info_bot_start" => {
                ecs.world.spawn((
                    Transform::from_pos_yaw(origin, yaw),
                    SpawnPoint {
                        kind: SpawnKind::Bot,
                        yaw,
                    },
                ));
            }
            "footbag_spawn" => {
                ecs.spawn_by_kind(EntityKind::Footbag, origin, yaw);
            }
            "world_pool_table" => {
                let net_id = ecs.alloc_net_id();
                let house_bot = ent.prop_i32("house_bot", 0) != 0;
                let tbl = PoolTable::with_scale(net_id, upm);
                let hw = tbl.width * 0.5;
                let hl = tbl.length * 0.5;
                ecs.world.spawn((
                    Transform::from_pos_yaw(origin, yaw),
                    HullCollider {
                        mins: Vec3::new(-hw, -hl, 0.0),
                        maxs: Vec3::new(hw, hl, tbl.height),
                        mask: CollisionMask::ALL,
                        solid: true,
                    },
                    RenderMeshRef::new("pool_table"),
                    NetReplicated {
                        net_id,
                        owner_peer_id: None,
                        dirty_mask: 0xFF,
                    },
                    tbl,
                    PoolTableState::new(net_id, house_bot),
                ));
            }
            "world_chess_table" => {
                let net_id = ecs.alloc_net_id();
                let house_bot = ent.prop_i32("house_bot", 0) != 0;
                let board = ChessBoard::with_scale(net_id, upm);
                let half = board.square_size * 4.0;
                ecs.world.spawn((
                    Transform::from_pos_yaw(origin, yaw),
                    HullCollider {
                        mins: Vec3::new(-half, -half, 0.0),
                        maxs: Vec3::new(half, half, 0.9 * upm),
                        mask: CollisionMask::ALL,
                        solid: true,
                    },
                    RenderMeshRef::new("chess_board"),
                    NetReplicated {
                        net_id,
                        owner_peer_id: None,
                        dirty_mask: 0xFF,
                    },
                    board,
                    ChessBoardState::new(net_id, house_bot),
                ));
            }
            "light" | "light_omni" => {
                let (color, energy) = parse_bsp_light(ent);
                let range = ent.prop_f32("omni_range", 12.0) * upm;
                ecs.world.spawn((
                    Transform::from_pos_yaw(origin, yaw),
                    LightEmitter {
                        kind: LightKind::Omni,
                        color,
                        energy,
                        range,
                        spot_angle_deg: 360.0,
                        shadow_enabled: false,
                    },
                ));
            }
            "light_spot" => {
                let (color, energy) = parse_bsp_light(ent);
                let range = ent.prop_f32("spot_range", 18.0) * upm;
                ecs.world.spawn((
                    Transform::from_pos_yaw(origin, yaw),
                    LightEmitter {
                        kind: LightKind::Spot,
                        color,
                        energy,
                        range,
                        spot_angle_deg: ent.prop_f32("spot_angle", 42.0),
                        shadow_enabled: false,
                    },
                ));
            }
            _ => {}
        }
    }

    if !has_player_spawn {
        ecs.world.spawn((
            Transform::from_pos_yaw(bsp.render.spawn_origin, bsp.render.spawn_yaw),
            SpawnPoint {
                kind: SpawnKind::Player,
                yaw: bsp.render.spawn_yaw,
            },
        ));
    }
}

fn parse_bsp_light(ent: &crate::bsp30::BspEntity) -> ([f32; 3], f32) {
    if let Some(raw) = ent.prop("_light") {
        let nums: Vec<f32> = raw
            .split_whitespace()
            .filter_map(|t| t.parse::<f32>().ok())
            .filter(|v| v.is_finite())
            .collect();
        if nums.len() >= 3 {
            let color = [
                (nums[0] / 255.0).clamp(0.0, 1.0),
                (nums[1] / 255.0).clamp(0.0, 1.0),
                (nums[2] / 255.0).clamp(0.0, 1.0),
            ];
            let energy = nums.get(3).copied().map(|b| (b / 100.0).max(0.1)).unwrap_or(2.0);
            return (color, energy);
        }
    }
    let color = ent
        .prop("light_color")
        .map(|s| parse_color255(s, [1.0, 0.94, 0.84]))
        .unwrap_or([1.0, 0.94, 0.84]);
    let energy = ent
        .prop("light_energy")
        .and_then(|s| s.parse::<f32>().ok())
        .filter(|v| v.is_finite())
        .unwrap_or_else(|| (ent.prop_f32("light", 200.0) / 100.0).max(0.1));
    (color, energy)
}

fn normalize_tex_key(name: &str) -> String {
    let trimmed = name.trim().replace('\\', "/").to_ascii_lowercase();
    let no_prefix = trimmed.strip_prefix("textures/").unwrap_or(&trimmed);
    no_prefix.strip_suffix(".png").unwrap_or(no_prefix).to_string()
}

fn fallback_checker_texture(name: &str, seed: usize) -> RgbaImage {
    let w = 32u32;
    let h = 32u32;
    let hue = ((seed * 53 + 41) % 256) as u8;
    let a = [
        90u8.saturating_add(hue / 3),
        95u8.saturating_add((hue.wrapping_mul(3)) / 4),
        105u8.saturating_add((255 - hue) / 3),
        255,
    ];
    let b = [
        a[0].saturating_sub(20),
        a[1].saturating_sub(20),
        a[2].saturating_sub(20),
        255,
    ];
    let mut data = vec![0u8; (w * h * 4) as usize];
    for y in 0..h {
        for x in 0..w {
            let c = if ((x / 8) + (y / 8)) % 2 == 0 { a } else { b };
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

/// Pure-Rust PNG decoder producing 8-bit RGBA `RgbaImage` (handles indexed, grayscale, RGB, RGBA).
pub fn decode_png_rgba(name: &str, bytes: &[u8]) -> Result<RgbaImage, String> {
    let mut decoder = png::Decoder::new(Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder
        .read_info()
        .map_err(|e| format!("PNG header error for `{name}`: {e}"))?;
    let mut buf = vec![0u8; reader.output_buffer_size()];
    let info = reader
        .next_frame(&mut buf)
        .map_err(|e| format!("PNG decode error for `{name}`: {e}"))?;
    let raw = &buf[..info.buffer_size()];
    let px_count = (info.width as usize) * (info.height as usize);
    let data = match info.color_type {
        png::ColorType::Rgba => raw.to_vec(),
        png::ColorType::Rgb => {
            let mut out = Vec::with_capacity(px_count * 4);
            for &[r, g, b] in raw.as_chunks::<3>().0 {
                out.extend_from_slice(&[r, g, b, 255]);
            }
            out
        }
        png::ColorType::GrayscaleAlpha => {
            let mut out = Vec::with_capacity(px_count * 4);
            for &[g, a] in raw.as_chunks::<2>().0 {
                out.extend_from_slice(&[g, g, g, a]);
            }
            out
        }
        png::ColorType::Grayscale => {
            let mut out = Vec::with_capacity(px_count * 4);
            for &g in raw {
                out.extend_from_slice(&[g, g, g, 255]);
            }
            out
        }
        png::ColorType::Indexed => {
            return Err(format!("PNG `{name}` remained indexed after EXPAND"));
        }
    };
    Ok(RgbaImage {
        name: name.to_string(),
        width: info.width,
        height: info.height,
        data,
    })
}
