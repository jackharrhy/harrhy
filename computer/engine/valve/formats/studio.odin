// Source Engine Studio Model (MDL + VVD + DX90 VTX) loader.
// Ported from noclip.website/src/SourceEngine/Studio.ts (LOD 0 static/rigid mesh path).
package formats

import le "core:encoding/endian"
import "core:strings"

MDL_MAGIC :: u32(0x54534449) // "IDST"
VVD_MAGIC :: u32(0x56534449) // "IDSV"

Studio_Vertex :: struct {
	pos:    [3]f32,
	normal: [3]f32,
	uv:     [2]f32,
}

Studio_Submesh :: struct {
	material: string,
	vertices: []Studio_Vertex,
	indices:  []u32,
}

Studio_Model :: struct {
	name:         string,
	checksum:     u32,
	submeshes:    []Studio_Submesh,
	search_dirs:  []string,
}

@(private)
VVD_Fixup :: struct {
	copy_src: u32,
	copy_dst: u32,
	count:    u32,
}

@(private)
vvd_remap :: proc(fixups: []VVD_Fixup, idx: u32) -> u32 {
	if len(fixups) == 0 { return idx }
	for f in fixups {
		if idx >= f.copy_dst && idx < f.copy_dst + f.count {
			return f.copy_src + (idx - f.copy_dst)
		}
	}
	return idx
}

@(private)
studio_cstr :: proc(data: []byte, off: int) -> string {
	if off < 0 || off >= len(data) { return "" }
	end := off
	for end < len(data) && data[end] != 0 { end += 1 }
	return string(data[off:end])
}

@(private)
studio_find_vmt :: proc(fs: ^Source_FS, dirs: []string, mat_name: string, allocator := context.allocator) -> string {
	base := normalize_source_path(mat_name)
	for d in dirs {
		cand := strings.concatenate({d, base, ".vmt"}, context.temp_allocator)
		if fs_exists(fs, cand) { return strings.clone(cand, allocator) }
	}
	return strings.clone(base, allocator)
}

studio_load :: proc(fs: ^Source_FS, mdl_path: string, skin := 0, allocator := context.allocator) -> (out: Studio_Model, ok: bool) {
	norm := normalize_source_path(mdl_path)
	stem := strings.trim_suffix(norm, ".mdl")
	vvd_path := strings.concatenate({stem, ".vvd"}, context.temp_allocator)
	vtx_path := strings.concatenate({stem, ".dx90.vtx"}, context.temp_allocator)

	mdl, m_ok := fs_read(fs, norm, context.temp_allocator)
	if !m_ok || len(mdl) < 0x100 { return }
	vvd, v_ok := fs_read(fs, vvd_path, context.temp_allocator)
	if !v_ok || len(vvd) < 0x40 { return }
	vtx, x_ok := fs_read(fs, vtx_path, context.temp_allocator)
	if !x_ok || len(vtx) < 0x24 { return }

	// Validate headers & checksums.
	mm, _ := le.get_u32(mdl[0:], .Little)
	mver, _ := le.get_u32(mdl[4:], .Little)
	if mm != MDL_MAGIC || mver < 44 || mver > 49 { return }
	checksum, _ := le.get_u32(mdl[8:], .Little)

	vm, _ := le.get_u32(vvd[0:], .Little)
	vver, _ := le.get_u32(vvd[4:], .Little)
	vchk, _ := le.get_u32(vvd[8:], .Little)
	if vm != VVD_MAGIC || vver != 4 || vchk != checksum { return }

	xver, _ := le.get_u32(vtx[0:], .Little)
	xchk, _ := le.get_u32(vtx[0x10:], .Little)
	if xver != 7 || xchk != checksum { return }

	// MDL directory tables.
	num_textures, _ := le.get_u32(mdl[0xCC:], .Little)
	texture_idx, _ := le.get_u32(mdl[0xD0:], .Little)
	num_cdtex, _ := le.get_u32(mdl[0xD4:], .Little)
	cdtex_idx, _ := le.get_u32(mdl[0xD8:], .Little)
	num_skinref, _ := le.get_u32(mdl[0xDC:], .Little)
	num_skinfam, _ := le.get_u32(mdl[0xE0:], .Little)
	skin_idx, _ := le.get_u32(mdl[0xE4:], .Little)
	num_bodyparts, _ := le.get_u32(mdl[0xE8:], .Little)
	bodypart_idx, _ := le.get_u32(mdl[0xEC:], .Little)

	dirs := make([]string, int(num_cdtex), allocator)
	for i in 0..<int(num_cdtex) {
		o := int(cdtex_idx) + i * 4
		if o + 4 > len(mdl) { break }
		soff, _ := le.get_u32(mdl[o:], .Little)
		raw_dir := normalize_source_path(studio_cstr(mdl, int(soff)))
		if len(raw_dir) > 0 && !strings.has_suffix(raw_dir, "/") {
			raw_dir = strings.concatenate({raw_dir, "/"}, context.temp_allocator)
		}
		dirs[i] = strings.concatenate({"materials/", raw_dir}, allocator)
	}

	mat_names := make([]string, int(num_textures), allocator)
	for i in 0..<int(num_textures) {
		to := int(texture_idx) + i * 0x40
		if to + 4 > len(mdl) { break }
		noff, _ := le.get_u32(mdl[to:], .Little)
		mat_names[i] = studio_find_vmt(fs, dirs, studio_cstr(mdl, to + int(noff)), allocator)
	}

	skin_clamp := clamp(skin, 0, max(int(num_skinfam) - 1, 0))
	skin_table := make([]u16, int(num_skinref), context.temp_allocator)
	for i in 0..<int(num_skinref) {
		so := int(skin_idx) + (skin_clamp * int(num_skinref) + i) * 2
		if so + 2 <= len(mdl) { skin_table[i], _ = le.get_u16(mdl[so:], .Little) }
	}

	// VVD fixups & vertex base.
	vvd_num_fixups, _ := le.get_u32(vvd[0x30:], .Little)
	vvd_fixup_off, _ := le.get_u32(vvd[0x34:], .Little)
	vvd_vert_off, _ := le.get_u32(vvd[0x38:], .Little)
	fixups := make([]VVD_Fixup, int(vvd_num_fixups), context.temp_allocator)
	copy_dst := u32(0)
	for i in 0..<int(vvd_num_fixups) {
		fo := int(vvd_fixup_off) + i * 0x0C
		if fo + 0x0C > len(vvd) { break }
		src, _ := le.get_u32(vvd[fo+4:], .Little)
		cnt, _ := le.get_u32(vvd[fo+8:], .Little)
		fixups[i] = {copy_src = src, copy_dst = copy_dst, count = cnt}
		copy_dst += cnt
	}

	// VTX bodypart table.
	vtx_bp_off, _ := le.get_u32(vtx[0x20:], .Little)
	has_topo := mver >= 49
	sg_stride := 0x19 + (8 if has_topo else 0)
	st_stride := 0x1B + (8 if has_topo else 0)

	subs := make([dynamic]Studio_Submesh, 0, 4, allocator)
	mdl_bp := int(bodypart_idx)
	vtx_bp := int(vtx_bp_off)
	for _ in 0..<int(num_bodyparts) {
		if mdl_bp + 0x10 > len(mdl) || vtx_bp + 0x08 > len(vtx) { break }
		mdl_num_models, _ := le.get_u32(mdl[mdl_bp+4:], .Little)
		mdl_model_off, _ := le.get_u32(mdl[mdl_bp+12:], .Little)
		vtx_model_off, _ := le.get_u32(vtx[vtx_bp+4:], .Little)

		// Take first submodel (index 0) per bodypart (default bodygroup).
		if mdl_num_models > 0 {
			mm_idx := mdl_bp + int(mdl_model_off)
			vm_idx := vtx_bp + int(vtx_model_off)
			if mm_idx + 0x74 <= len(mdl) && vm_idx + 0x08 <= len(vtx) {
				num_meshes, _ := le.get_u32(mdl[mm_idx+0x48:], .Little)
				mesh_off, _ := le.get_u32(mdl[mm_idx+0x4C:], .Little)
				vert_byte_off, _ := le.get_u32(mdl[mm_idx+0x54:], .Little)
				first_vert := vert_byte_off / 0x30

				lod_off, _ := le.get_u32(vtx[vm_idx+4:], .Little)
				vl_idx := vm_idx + int(lod_off) // LOD 0
				if vl_idx + 0x0C <= len(vtx) {
					vtx_mesh_off, _ := le.get_u32(vtx[vl_idx+4:], .Little)
					mdl_mesh := mm_idx + int(mesh_off)
					vtx_mesh := vl_idx + int(vtx_mesh_off)
					for _ in 0..<int(num_meshes) {
						if mdl_mesh + 0x74 > len(mdl) || vtx_mesh + 9 > len(vtx) { break }
						skin_ref, _ := le.get_u32(mdl[mdl_mesh+0:], .Little)
						mdl_mvert_off, _ := le.get_u32(mdl[mdl_mesh+0x0C:], .Little)
						num_sg, _ := le.get_u32(vtx[vtx_mesh+0:], .Little)
						sg_off, _ := le.get_u32(vtx[vtx_mesh+4:], .Little)

						mat_path := ""
						if int(skin_ref) < len(skin_table) {
							ti := int(skin_table[int(skin_ref)])
							if ti < len(mat_names) { mat_path = mat_names[ti] }
						}

						verts := make([dynamic]Studio_Vertex, 0, 128, allocator)
						idxs := make([dynamic]u32, 0, 256, allocator)

						sg_idx := vtx_mesh + int(sg_off)
						for _ in 0..<int(num_sg) {
							if sg_idx + 0x19 > len(vtx) { break }
							sg_nv, _ := le.get_u32(vtx[sg_idx+0:], .Little)
							sg_vo, _ := le.get_u32(vtx[sg_idx+4:], .Little)
							sg_io, _ := le.get_u32(vtx[sg_idx+12:], .Little)
							sg_ns, _ := le.get_u32(vtx[sg_idx+16:], .Little)
							sg_so, _ := le.get_u32(vtx[sg_idx+20:], .Little)

							base := u32(len(verts))
							vo := sg_idx + int(sg_vo)
							for vi in 0..<int(sg_nv) {
								vptr := vo + vi * 9
								if vptr + 9 > len(vtx) { break }
								orig_id, _ := le.get_u16(vtx[vptr+4:], .Little)
								mv := first_vert + mdl_mvert_off + u32(orig_id)
								vv := vvd_remap(fixups, mv)
								vp := int(vvd_vert_off) + int(vv) * 0x30
								if vp + 0x30 > len(vvd) { break }
								px, _ := le.get_f32(vvd[vp+0x10:], .Little)
								py, _ := le.get_f32(vvd[vp+0x14:], .Little)
								pz, _ := le.get_f32(vvd[vp+0x18:], .Little)
								nx, _ := le.get_f32(vvd[vp+0x1C:], .Little)
								ny, _ := le.get_f32(vvd[vp+0x20:], .Little)
								nz, _ := le.get_f32(vvd[vp+0x24:], .Little)
								tu, _ := le.get_f32(vvd[vp+0x28:], .Little)
								tv, _ := le.get_f32(vvd[vp+0x2C:], .Little)
								append(&verts, Studio_Vertex{
									pos = {px, py, pz},
									normal = {nx, ny, nz},
									uv = {tu, tv},
								})
							}

							io := sg_idx + int(sg_io)
							st_idx := sg_idx + int(sg_so)
							for _ in 0..<int(sg_ns) {
								if st_idx + 0x1B > len(vtx) { break }
								s_ni, _ := le.get_u32(vtx[st_idx+0:], .Little)
								s_io, _ := le.get_u32(vtx[st_idx+4:], .Little)
								s_fl := vtx[st_idx+0x12] // StripHeader_t.flags (0x10..0x11 is i16 numBones)
								if (s_fl & 0x01) != 0 { // STRIP_IS_TRILIST (Source CW -> engine CCW)
									for ii := 0; ii + 2 < int(s_ni); ii += 3 {
										bo := io + (int(s_io)+ii)*2
										if bo + 6 > len(vtx) { break }
										a, _ := le.get_u16(vtx[bo+0:], .Little)
										b, _ := le.get_u16(vtx[bo+2:], .Little)
										c, _ := le.get_u16(vtx[bo+4:], .Little)
										append(&idxs, base+u32(a), base+u32(c), base+u32(b))
									}
								} else if (s_fl & 0x02) != 0 && !has_topo { // legacy v7 tristrip (Source CW -> engine CCW)
									for ii := 0; ii + 2 < int(s_ni); ii += 1 {
										bo := io + (int(s_io)+ii)*2
										if bo + 6 > len(vtx) { break }
										a, _ := le.get_u16(vtx[bo+0:], .Little)
										b, _ := le.get_u16(vtx[bo+2:], .Little)
										c, _ := le.get_u16(vtx[bo+4:], .Little)
										if a == b || b == c || a == c { continue }
										if ii & 1 == 0 {
											append(&idxs, base+u32(a), base+u32(c), base+u32(b))
										} else {
											append(&idxs, base+u32(a), base+u32(b), base+u32(c))
										}
									}
								}
								st_idx += st_stride
							}
							sg_idx += sg_stride
						}

						if len(verts) > 0 && len(idxs) >= 3 {
							append(&subs, Studio_Submesh{
								material = strings.clone(mat_path, allocator),
								vertices = verts[:],
								indices = idxs[:],
							})
						} else {
							delete(verts)
							delete(idxs)
						}
						mdl_mesh += 0x74
						vtx_mesh += 9
					}
				}
			}
		}
		mdl_bp += 0x10
		vtx_bp += 0x08
	}

	for m in mat_names { delete(m, allocator) }
	delete(mat_names, allocator)

	out = Studio_Model{
		name = strings.clone(norm, allocator),
		checksum = checksum,
		submeshes = subs[:],
		search_dirs = dirs,
	}
	return out, len(out.submeshes) > 0
}

studio_destroy :: proc(m: ^Studio_Model, allocator := context.allocator) {
	delete(m.name, allocator)
	for s in m.submeshes {
		delete(s.material, allocator)
		delete(s.vertices, allocator)
		delete(s.indices, allocator)
	}
	delete(m.submeshes, allocator)
	for d in m.search_dirs { delete(d, allocator) }
	delete(m.search_dirs, allocator)
	m^ = {}
}
