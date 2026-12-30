// Source Engine BSP (v19/20/21) reader ported from noclip.website/src/SourceEngine/BSPFile.ts
// and StaticDetailObject.ts (sprp).
package formats

import le "core:encoding/endian"
import "core:strings"

BSP_MAGIC :: u32(0x50534256) // "VBSP"

BSP_Lump_Type :: enum int {
	Entities             = 0,
	Planes               = 1,
	Texdata              = 2,
	Vertexes             = 3,
	Texinfo              = 6,
	Faces                = 7,
	Lighting             = 8,
	Edges                = 12,
	Surfedges            = 13,
	Models               = 14,
	Worldlights          = 15,
	Brushes              = 18,
	Brushsides           = 19,
	Game_Lump            = 35,
	Pakfile              = 40,
	Texdata_String_Data  = 43,
	Texdata_String_Table = 44,
	Overlays             = 45,
	Lighting_HDR         = 53,
	Worldlights_HDR      = 54,
	Faces_HDR            = 58,
}

TEXINFO_SKY2D     :: u32(0x0002)
TEXINFO_SKY       :: u32(0x0004)
TEXINFO_TRANS     :: u32(0x0010)
TEXINFO_NODRAW    :: u32(0x0080)
TEXINFO_NOLIGHT   :: u32(0x0400)
TEXINFO_BUMPLIGHT :: u32(0x0800)

BSP_Lump_Header :: struct {
	offset:  u32,
	length:  u32,
	version: u32,
	fourcc:  u32,
}

BSP_Plane :: struct {
	normal: [3]f32,
	dist:   f32,
	kind:   i32,
}

BSP_Texdata :: struct {
	reflectivity: [3]f32,
	name_index:   i32,
	width:        i32,
	height:       i32,
	name:         string,
}

BSP_Texinfo :: struct {
	s:       [4]f32,
	t:       [4]f32,
	ls:      [4]f32,
	lt:      [4]f32,
	flags:   u32,
	texdata: i32,
}

BSP_Face :: struct {
	plane_num:      u16,
	side:           u8,
	on_node:        u8,
	first_edge:     i32,
	num_edges:      u16,
	texinfo:        i16,
	disp_info:      i16,
	styles:         [4]u8,
	light_ofs:      i32,
	area:           f32,
	lm_mins:        [2]i32,
	lm_size:        [2]i32,
}

BSP_Model :: struct {
	mins:       [3]f32,
	maxs:       [3]f32,
	origin:     [3]f32,
	first_face: i32,
	num_faces:  i32,
}

BSP_Brush :: struct {
	first_side: i32,
	num_sides:  i32,
	contents:   u32,
}

BSP_Brushside :: struct {
	plane_num: u16,
	texinfo:   i16,
	disp_info: i16,
	bevel:     i16,
}

BSP_Overlay :: struct {
	id:           u32,
	texinfo:      u16,
	face_count:   u16,
	render_order: u16,
	faces:        []i32,
	u0, u1:       f32,
	v0, v1:       f32,
	uv_points:    [4][3]f32,
	origin:       [3]f32,
	basis_normal: [3]f32,
}

BSP_Static_Prop :: struct {
	model:  string,
	pos:    [3]f32,
	angles: [3]f32,
	scale:  f32,
	skin:   i32,
	solid:  u8,
	flags:  u32,
}

BSP_Worldlight :: struct {
	pos:            [3]f32,
	intensity:      [3]f32,
	normal:         [3]f32,
	cluster:        u32,
	type:           u32, // 0=surface, 1=point, 2=spot, 3=skylight, 4=quake, 5=skyambient
	style:          u32,
	stopdot:        f32,
	stopdot2:       f32,
	exponent:       f32,
	radius:         f32,
	constant_attn:  f32,
	linear_attn:    f32,
	quadratic_attn: f32,
	flags:          u32,
}

BSP_File :: struct {
	raw:          []byte,
	version:      i32,
	entities_raw: string,
	planes:       []BSP_Plane,
	vertexes:     [][3]f32,
	edges:        [][2]u16,
	surfedges:    []i32,
	texdatas:     []BSP_Texdata,
	texinfos:     []BSP_Texinfo,
	faces:        []BSP_Face,
	models:       []BSP_Model,
	brushes:      []BSP_Brush,
	brushsides:   []BSP_Brushside,
	overlays:     []BSP_Overlay,
	worldlights:  []BSP_Worldlight,
	static_props: []BSP_Static_Prop,
	prop_dict:    []string,
	lighting_hdr: []byte,
	lighting_ldr: []byte,
	pakfile:      []byte,
}

@(private)
bsp_lump :: proc(raw: []byte, hdr: [64]BSP_Lump_Header, t: BSP_Lump_Type) -> []byte {
	l := hdr[int(t)]
	if l.length == 0 { return nil }
	s := int(l.offset)
	e := s + int(l.length)
	if s < 0 || e > len(raw) { return nil }
	return raw[s:e]
}

@(private)
bsp_cstr_at :: proc(data: []byte, off: int) -> string {
	if off < 0 || off >= len(data) { return "" }
	end := off
	for end < len(data) && data[end] != 0 { end += 1 }
	return string(data[off:end])
}

@(private)
bsp_vec3 :: proc(data: []byte, off: int) -> [3]f32 {
	x, _ := le.get_f32(data[off+0:], .Little)
	y, _ := le.get_f32(data[off+4:], .Little)
	z, _ := le.get_f32(data[off+8:], .Little)
	return {x, y, z}
}

@(private)
bsp_vec4 :: proc(data: []byte, off: int) -> [4]f32 {
	x, _ := le.get_f32(data[off+0:], .Little)
	y, _ := le.get_f32(data[off+4:], .Little)
	z, _ := le.get_f32(data[off+8:], .Little)
	w, _ := le.get_f32(data[off+12:], .Little)
	return {x, y, z, w}
}

@(private)
parse_sprp :: proc(data: []byte, version: u32, bsp_version: i32, allocator := context.allocator) -> (dict: []string, props: []BSP_Static_Prop) {
	if len(data) < 12 { return }
	at := 0
	dc, _ := le.get_u32(data[at:], .Little); at += 4
	d := make([]string, int(dc), allocator)
	for i in 0..<int(dc) {
		if at + 128 > len(data) { break }
		s := bsp_cstr_at(data[at:at+128], 0)
		d[i] = strings.clone(s, allocator)
		at += 128
	}
	if at + 4 > len(data) { return d, nil }
	leaf_count, _ := le.get_u32(data[at:], .Little); at += 4
	at += int(leaf_count) * 2
	if at + 4 > len(data) { return d, nil }
	obj_count, _ := le.get_u32(data[at:], .Little); at += 4
	out := make([dynamic]BSP_Static_Prop, 0, int(obj_count), allocator)
	for _ in 0..<int(obj_count) {
		if at + 0x38 > len(data) { break }
		pos := bsp_vec3(data, at)
		ang := bsp_vec3(data, at+12)
		ptype, _ := le.get_u16(data[at+24:], .Little)
		solid := data[at+30]
		flags := u32(data[at+31])
		skin, _ := le.get_i32(data[at+32:], .Little)
		at += 0x38
		if version >= 5 {
			if at + 4 > len(data) { break }
			at += 4
		}
		if version >= 6 && version <= 7 {
			if at + 4 > len(data) { break }
			at += 4
		}
		if version >= 8 {
			if at + 4 > len(data) { break }
			at += 4
		}
		scale := f32(1.0)
		if bsp_version == 21 || bsp_version == 22 {
			if version >= 7 { at += 4 }
			if version >= 9 { at += 4 }
			if version >= 10 { at += 4 }
			if version >= 11 && at + 4 <= len(data) {
				scale, _ = le.get_f32(data[at:], .Little)
				at += 4
			}
		} else if bsp_version == 19 || bsp_version == 20 {
			if version >= 7 && at + 8 <= len(data) {
				flags, _ = le.get_u32(data[at:], .Little)
				at += 8
			}
		}
		model := ""
		if int(ptype) < len(d) { model = d[int(ptype)] }
		append(&out, BSP_Static_Prop{
			model = model,
			pos = pos,
			angles = ang,
			scale = scale if scale > 0 else 1.0,
			skin = skin,
			solid = solid,
			flags = flags,
		})
	}
	return d, out[:]
}

bsp_parse :: proc(raw: []byte, allocator := context.allocator) -> (b: BSP_File, ok: bool) {
	if len(raw) < 8 + 64 * 16 { return }
	magic, _ := le.get_u32(raw[0:], .Little)
	if magic != BSP_MAGIC { return }
	ver, _ := le.get_i32(raw[4:], .Little)
	if ver < 19 || ver > 25 { return }

	hdr: [64]BSP_Lump_Header
	for i in 0..<64 {
		o := 8 + i * 16
		hdr[i].offset, _ = le.get_u32(raw[o+0:], .Little)
		hdr[i].length, _ = le.get_u32(raw[o+4:], .Little)
		hdr[i].version, _ = le.get_u32(raw[o+8:], .Little)
		hdr[i].fourcc, _ = le.get_u32(raw[o+12:], .Little)
	}

	b.raw = raw
	b.version = ver
	b.entities_raw = string(bsp_lump(raw, hdr, .Entities))
	b.pakfile = bsp_lump(raw, hdr, .Pakfile)
	b.lighting_hdr = bsp_lump(raw, hdr, .Lighting_HDR)
	b.lighting_ldr = bsp_lump(raw, hdr, .Lighting)

	// Planes (20 bytes each)
	if pl := bsp_lump(raw, hdr, .Planes); len(pl) > 0 {
		n := len(pl) / 20
		b.planes = make([]BSP_Plane, n, allocator)
		for i in 0..<n {
			o := i * 20
			dist, _ := le.get_f32(pl[o+12:], .Little)
			kind, _ := le.get_i32(pl[o+16:], .Little)
			b.planes[i] = {normal = bsp_vec3(pl, o), dist = dist, kind = kind}
		}
	}

	// Vertexes (12 bytes each)
	if vx := bsp_lump(raw, hdr, .Vertexes); len(vx) > 0 {
		n := len(vx) / 12
		b.vertexes = make([][3]f32, n, allocator)
		for i in 0..<n { b.vertexes[i] = bsp_vec3(vx, i * 12) }
	}

	// Edges (4 bytes each)
	if ed := bsp_lump(raw, hdr, .Edges); len(ed) > 0 {
		n := len(ed) / 4
		b.edges = make([][2]u16, n, allocator)
		for i in 0..<n {
			a, _ := le.get_u16(ed[i*4+0:], .Little)
			c, _ := le.get_u16(ed[i*4+2:], .Little)
			b.edges[i] = {a, c}
		}
	}

	// Surfedges (4 bytes each)
	if se := bsp_lump(raw, hdr, .Surfedges); len(se) > 0 {
		n := len(se) / 4
		b.surfedges = make([]i32, n, allocator)
		for i in 0..<n { b.surfedges[i], _ = le.get_i32(se[i*4:], .Little) }
	}

	// Texdata + string table (32 bytes each)
	sdata := bsp_lump(raw, hdr, .Texdata_String_Data)
	stable := bsp_lump(raw, hdr, .Texdata_String_Table)
	if td := bsp_lump(raw, hdr, .Texdata); len(td) > 0 {
		n := len(td) / 32
		b.texdatas = make([]BSP_Texdata, n, allocator)
		for i in 0..<n {
			o := i * 32
			ni, _ := le.get_i32(td[o+12:], .Little)
			tw, _ := le.get_i32(td[o+16:], .Little)
			th, _ := le.get_i32(td[o+20:], .Little)
			name := ""
			if int(ni) >= 0 && int(ni)*4 + 4 <= len(stable) {
				soff, _ := le.get_i32(stable[int(ni)*4:], .Little)
				name = bsp_cstr_at(sdata, int(soff))
			}
			b.texdatas[i] = {
				reflectivity = bsp_vec3(td, o),
				name_index = ni,
				width = tw,
				height = th,
				name = strings.clone(name, allocator),
			}
		}
	}

	// Texinfo (72 bytes each)
	if ti := bsp_lump(raw, hdr, .Texinfo); len(ti) > 0 {
		n := len(ti) / 72
		b.texinfos = make([]BSP_Texinfo, n, allocator)
		for i in 0..<n {
			o := i * 72
			fl, _ := le.get_u32(ti[o+64:], .Little)
			tdi, _ := le.get_i32(ti[o+68:], .Little)
			b.texinfos[i] = {
				s = bsp_vec4(ti, o),
				t = bsp_vec4(ti, o+16),
				ls = bsp_vec4(ti, o+32),
				lt = bsp_vec4(ti, o+48),
				flags = fl,
				texdata = tdi,
			}
		}
	}

	// Faces (prefer HDR faces if present, 56 bytes each)
	fc := bsp_lump(raw, hdr, .Faces_HDR)
	if len(fc) == 0 { fc = bsp_lump(raw, hdr, .Faces) }
	if len(fc) > 0 {
		n := len(fc) / 56
		b.faces = make([]BSP_Face, n, allocator)
		for i in 0..<n {
			o := i * 56
			pn, _ := le.get_u16(fc[o+0:], .Little)
			fe, _ := le.get_i32(fc[o+4:], .Little)
			ne, _ := le.get_u16(fc[o+8:], .Little)
			tio, _ := le.get_i16(fc[o+10:], .Little)
			di, _ := le.get_i16(fc[o+12:], .Little)
			lo, _ := le.get_i32(fc[o+20:], .Little)
			ar, _ := le.get_f32(fc[o+24:], .Little)
			lx, _ := le.get_i32(fc[o+28:], .Little)
			ly, _ := le.get_i32(fc[o+32:], .Little)
			lw, _ := le.get_i32(fc[o+36:], .Little)
			lh, _ := le.get_i32(fc[o+40:], .Little)
			b.faces[i] = {
				plane_num = pn,
				side = fc[o+2],
				on_node = fc[o+3],
				first_edge = fe,
				num_edges = ne,
				texinfo = tio,
				disp_info = di,
				styles = {fc[o+16], fc[o+17], fc[o+18], fc[o+19]},
				light_ofs = lo,
				area = ar,
				lm_mins = {lx, ly},
				lm_size = {lw, lh},
			}
		}
	}

	// Models (48 bytes each)
	if md := bsp_lump(raw, hdr, .Models); len(md) > 0 {
		n := len(md) / 48
		b.models = make([]BSP_Model, n, allocator)
		for i in 0..<n {
			o := i * 48
			ff, _ := le.get_i32(md[o+40:], .Little)
			nf, _ := le.get_i32(md[o+44:], .Little)
			b.models[i] = {
				mins = bsp_vec3(md, o),
				maxs = bsp_vec3(md, o+12),
				origin = bsp_vec3(md, o+24),
				first_face = ff,
				num_faces = nf,
			}
		}
	}

	// Brushes (12 bytes each) and Brushsides (8 bytes each)
	if br := bsp_lump(raw, hdr, .Brushes); len(br) > 0 {
		n := len(br) / 12
		b.brushes = make([]BSP_Brush, n, allocator)
		for i in 0..<n {
			o := i * 12
			fs, _ := le.get_i32(br[o+0:], .Little)
			ns, _ := le.get_i32(br[o+4:], .Little)
			ct, _ := le.get_u32(br[o+8:], .Little)
			b.brushes[i] = {first_side = fs, num_sides = ns, contents = ct}
		}
	}
	if bs := bsp_lump(raw, hdr, .Brushsides); len(bs) > 0 {
		n := len(bs) / 8
		b.brushsides = make([]BSP_Brushside, n, allocator)
		for i in 0..<n {
			o := i * 8
			pn, _ := le.get_u16(bs[o+0:], .Little)
			ti, _ := le.get_i16(bs[o+2:], .Little)
			di, _ := le.get_i16(bs[o+4:], .Little)
			bv, _ := le.get_i16(bs[o+6:], .Little)
			b.brushsides[i] = {plane_num = pn, texinfo = ti, disp_info = di, bevel = bv}
		}
	}

	// Overlays (352 bytes each)
	if ov := bsp_lump(raw, hdr, .Overlays); len(ov) > 0 {
		stride :: 352
		n := len(ov) / stride
		b.overlays = make([]BSP_Overlay, n, allocator)
		for i in 0..<n {
			o := i * stride
			id, _ := le.get_u32(ov[o+0:], .Little)
			tio, _ := le.get_u16(ov[o+4:], .Little)
			fcro, _ := le.get_u16(ov[o+6:], .Little)
			fcnt := fcro & 0x3FFF
			ro := fcro >> 14
			fslice := make([]i32, int(fcnt), allocator)
			for j in 0..<int(fcnt) {
				if j < 64 { fslice[j], _ = le.get_i32(ov[o+8+j*4:], .Little) }
			}
			u0, _ := le.get_f32(ov[o+264:], .Little)
			u1, _ := le.get_f32(ov[o+268:], .Little)
			v0, _ := le.get_f32(ov[o+272:], .Little)
			v1, _ := le.get_f32(ov[o+276:], .Little)
			b.overlays[i] = {
				id = id,
				texinfo = tio,
				face_count = fcnt,
				render_order = ro,
				faces = fslice,
				u0 = u0, u1 = u1, v0 = v0, v1 = v1,
				uv_points = {
					bsp_vec3(ov, o+280),
					bsp_vec3(ov, o+292),
					bsp_vec3(ov, o+304),
					bsp_vec3(ov, o+316),
				},
				origin = bsp_vec3(ov, o+328),
				basis_normal = bsp_vec3(ov, o+340),
			}
		}
	}

	// Worldlights (prefer HDR lump 54, fallback to lump 15).
	wl := bsp_lump(raw, hdr, .Worldlights_HDR)
	wl_ver := hdr[int(BSP_Lump_Type.Worldlights_HDR)].version
	if len(wl) == 0 {
		wl = bsp_lump(raw, hdr, .Worldlights)
		wl_ver = hdr[int(BSP_Lump_Type.Worldlights)].version
	}
	if len(wl) > 0 {
		stride := 0x64 if wl_ver == 1 else 0x58
		n := len(wl) / stride
		b.worldlights = make([]BSP_Worldlight, n, allocator)
		for i in 0..<n {
			o := i * stride
			off := o + (0x0C if wl_ver == 1 else 0)
			cl, _ := le.get_u32(wl[off+0x24:], .Little)
			ty, _ := le.get_u32(wl[off+0x28:], .Little)
			st, _ := le.get_u32(wl[off+0x2C:], .Little)
			sd, _ := le.get_f32(wl[off+0x30:], .Little)
			sd2, _ := le.get_f32(wl[off+0x34:], .Little)
			ex, _ := le.get_f32(wl[off+0x38:], .Little)
			rd, _ := le.get_f32(wl[off+0x3C:], .Little)
			ca, _ := le.get_f32(wl[off+0x40:], .Little)
			la_v, _ := le.get_f32(wl[off+0x44:], .Little)
			qa, _ := le.get_f32(wl[off+0x48:], .Little)
			fl, _ := le.get_u32(wl[off+0x4C:], .Little)
			b.worldlights[i] = {
				pos = bsp_vec3(wl, o),
				intensity = bsp_vec3(wl, o+0x0C),
				normal = bsp_vec3(wl, o+0x18),
				cluster = cl,
				type = ty,
				style = st,
				stopdot = sd,
				stopdot2 = sd2,
				exponent = ex,
				radius = rd,
				constant_attn = ca,
				linear_attn = la_v,
				quadratic_attn = qa,
				flags = fl,
			}
		}
	}

	// Game lump -> sprp static props
	if gl := bsp_lump(raw, hdr, .Game_Lump); len(gl) >= 4 {
		cnt, _ := le.get_u32(gl[0:], .Little)
		for i in 0..<int(cnt) {
			go := 4 + i * 16
			if go + 16 > len(gl) { break }
			gid, _ := le.get_u32(gl[go+0:], .Little)
			gver, _ := le.get_u16(gl[go+6:], .Little)
			goff, _ := le.get_u32(gl[go+8:], .Little)
			glen, _ := le.get_u32(gl[go+12:], .Little)
			if gid == 0x73707270 { // 'sprp' LE
				s := int(goff)
				e := s + int(glen)
				if s >= 0 && e <= len(raw) {
					b.prop_dict, b.static_props = parse_sprp(raw[s:e], u32(gver), ver, allocator)
				}
			}
		}
	}
	return b, true
}

bsp_destroy :: proc(b: ^BSP_File, allocator := context.allocator) {
	delete(b.planes, allocator)
	delete(b.vertexes, allocator)
	delete(b.edges, allocator)
	delete(b.surfedges, allocator)
	for td in b.texdatas { delete(td.name, allocator) }
	delete(b.texdatas, allocator)
	delete(b.texinfos, allocator)
	delete(b.faces, allocator)
	delete(b.models, allocator)
	delete(b.brushes, allocator)
	delete(b.brushsides, allocator)
	for ov in b.overlays { delete(ov.faces, allocator) }
	delete(b.overlays, allocator)
	delete(b.worldlights, allocator)
	for s in b.prop_dict { delete(s, allocator) }
	delete(b.prop_dict, allocator)
	delete(b.static_props, allocator)
	b^ = {}
}
