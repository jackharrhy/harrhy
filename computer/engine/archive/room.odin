// FBRA describes an ordered room. A section is either a prefix or one
// complete mesh, so a live compiler can retain an unchanged page by slot.
// Terrain pages follow the prefix. Sun colour and indexed contacts come last.
package archive

import "core:math"
import "core:strings"

// A compiled page and a program mesh can grow independently. The low
// bit records ownership, so room retirement never frees program geometry.
mesh_id :: proc(slot: int) -> u32 {
    return u32(slot)*2
}

Game_Mesh :: enum u32 {
    Arc, Bag, Bot, Box, Sphere, Ring, Tire, Strut, Coil, Sandbox, Monitor, Shadow_Clear, Cable_Run, Prototype,
}

game_mesh :: proc "contextless"(name: Game_Mesh) -> u32 {
    return 1+2*u32(name)
}

ACTOR_BYTES :: 100
WIRE_BYTES :: 44
SWEEP_MESH :: 0x0400_0000
DRAPE_MESH :: 0x0600_0000
// Working keys for terrain subdivision reserve a run per height field.
STRIP_BUDGET :: 128
FIELD_MESH :: 0x0800_0000
INSTANCE_GROUP :: 0x1000_0000
ROOM_GROUND :: 0x2000_0000
ROOM_WEAR :: 0x0100_0000
// Optional live lighting section between the sun and indexed contacts.
LIGHT_SECTION :: 0x314c4246 // FBL1
ROOM_SUN :: 0x4000_0000
LIGHTMAP :: 0x8000_0000
PROJECTED :: 0x8000_0000
// Explicit UVs with the same finish sheet used by projected surfaces.
UV_FINISH :: 0x4000_0000
// External material images carry a UTF-8 binding name after the indices.
// GPU handles are local to each viewer and never enter a cooked room.
INPUT_IMAGE :: 0x1000_0000
IMAGE_PATH :: 64

valid_image_binding :: proc(path:string) -> bool {
	if len(path)==0 || len(path)>=IMAGE_PATH {return false}
	for c in path {if c<32 {return false}}
	if path=="mnt/display/main" {return true}
	if strings.has_prefix(path,"output/") {return len(path)>7 && len(path)<=39}
	return strings.has_prefix(path,"image:") && len(path)>6 && !strings.contains_any(path,",;")
}

RESOURCES :: 0x2000_0000
// Archive roles are not GPU handles. UV finishes keep their existing u16 tile.
FONT_SURFACE :: RESOURCES+1
BOARD_SURFACE :: RESOURCES+2
SKY_SURFACE :: RESOURCES+3
LAYER_SURFACE :: RESOURCES+(1<<16)
PRINT_SURFACE :: RESOURCES+(2<<16)

// Dense interleaved families. A new tile, camera or board cannot run into
// another family. The wire format keeps zero for "no resource".
Resource :: enum u32 {
	Tile, Sheet, Terrain, Font, Board, Panorama, Print, Grade, Sun, Cloud, Pulse,
	Coating, Sun_Block, Scene, Paths, Bounce, Flux, Chart, Staging,
	Camera, Camera_Block, Projector_Block, Projection, Depth,
	Sprite, Halo, Ribbon, Projected_Field, Water_Field, Terrain_Field,
	Scene_Lights, Shadow_Atlas, Shadow_Mats, Irradiance_Vol, Reflections,
	Probe_Stage, Refl_Capture, Refl_Scratch, Refl_Params,
	Rad_BVH, Rad_Emitters,
	Sheet_Array, Coat_Strokes, Cull_Bounds, Cull_Instances, Cull_Params, Cull_Out,
	Model_Wear, Shadow_Instances, Shadow_Indices, Finish_Cache, Root_Rows, Root_Views, Root_Lists,
}

// Retained surfaces use the FE generation/index ABI. These are created
// once per cart lifetime, so the initial generation stays live until exit.
Surface :: enum u32 { Console, Radial, Hud }

surface :: proc "contextless"(name: Surface, index: u32 = 0) -> u32 {
	if index >= u32(max(u16))/len(Surface) { return 0 }
	return (1<<16) | (1+u32(name)+index*len(Surface))
}

resource :: proc "contextless"(name: Resource, index: u32 = 0) -> u32 {
	if index >= max(u32)/len(Resource) { return 0 }
	return 1+u32(name)+index*len(Resource)
}

is_resource :: proc "contextless"(id:u32, name:Resource) -> bool {
	return id != 0 && (id-1)%len(Resource)==u32(name)
}

resource_index :: proc "contextless"(id:u32) -> u32 {
	return (id-1)/len(Resource)
}

// Panel capabilities and mesh channels are shared by the builder and reader.
// No board identities or brand-specific geometry enter the wire vocabulary.
PANEL_SCREEN :: 2
PANEL_BUS :: 8
PANEL_GANTRY :: 16
PANEL_SELECTOR :: 32
PANEL_KEYS :: 64
PANEL_MIXER :: 128
PANEL_SYNTH :: 256
PANEL_TRACK :: 512
PANEL_FX :: 1024
PANEL_MONITOR :: 2048
PANEL_SUM :: 4096
PANEL_WALL :: 8192
PANEL_INSERTS :: 32768
PANEL_CHANNELS :: 16384 // Four MIDI channels packed in the upper word, one per tap
PATCH_BUS :: 256 // + 8*inlet + tap, inlet zero feeds a multiple
// Module roles occupy the same upper word as sequencer tap addresses.
STITCH_RETURN :: 1<<16 // Only on summing consoles
CV_SEND :: 1<<16
CV_RECEIVE :: 2<<16
SAMPLER :: 3<<16
MIDI_GROUPS :: PANEL_TRACK | PANEL_CHANNELS | (1<<31)
RACKABLE :: PANEL_SUM | PANEL_SYNTH | PANEL_MIXER | PANEL_FX | PANEL_TRACK
STUDIO :: RACKABLE | PANEL_KEYS | PANEL_MONITOR
BAY :: 28 // rack frame, only for rackable instruments
PATCH_IN :: 29
PATCH_OUT :: 30
CASEWORK :: 31
LEAD :: 32
KEY_COUNT :: 21
KEY_WIDTH :: 0.078
PANEL_HINT :: 128
BUS_CONFIG :: 12+PANEL_HINT
// Gantries carry a job identity and removable mount frames.
FACTORY_PART :: u32(1<<31)
DISPLAY_MOUNT :: u32(1<<30)
PART_CODE :: 16
FIXTURE :: 28 + PART_CODE
SEAT_BYTES :: PART_CODE + 4 + 6*12 + 16
// A gantry packs the seat count above the low byte used for its kind.
panel_flags :: proc(raw: u32) -> u32 {
    return raw & 255 if raw & PANEL_GANTRY != 0 else raw
}
grouped :: proc(flags:u32) -> bool {
    return panel_flags(flags) & (PANEL_TRACK|PANEL_CHANNELS|PANEL_INSERTS|0xffff0000) == MIDI_GROUPS
}
bus_bytes :: proc(flags: u32) -> int {
    if grouped(flags) { return BUS_CONFIG + 8 }
    if flags & PANEL_GANTRY == 0 { return BUS_CONFIG }
    return BUS_CONFIG + FIXTURE + int(flags>>8)*SEAT_BYTES
}
// The low channels are 32 lamps, then 32 push contacts.
FIRST_BUTTON :: 33
POWER_KEY :: 65
SOCKET :: 66
CABLE :: 67
COPPER :: 69
DISPLAY :: 68
GANTRY :: 70
TOOL :: 71
STOCK :: 72
CARRIAGE :: 73
SCRAP :: 74
FITTED :: SCRAP+1
// FPB1 carries one unsigned 16-bit length for the cold ROM.
ROM_BYTES :: 65535
JOB_MOVES :: (ROM_BYTES-28)/10
JOB_ETCH :: 0x8000 // High bit of the big-endian FJOB move count.
JOB_TOOL_TENTHS :: 0x4000 // Motion byte = radius in encoder counts, then rapid bit.
SERVO_BUS :: 32
RAIL_BUS :: 33
PACKET_LINK :: 34
LIFT_BUS :: 35

// Sort the contacts by number even when the landing brushes move in the document.
contact_x :: proc(stops, floor: u16) -> f64 {
    x: f64
    for i in u16(1)..=9 {
        if stops & (1<<i) != 0 && i != floor { x += 0.18 if i < floor else -0.18 }
    }
    return x
}
LIFT_CAR :: 1
LIFT_GATE :: 2

Mount :: struct {
    code: [PART_CODE]byte,
    channel: u32,
    origin: [3]f32,
    basis: [3][3]f32,
    size, bolts, paint: [3]f32,
    density: f32,
}

Peripheral :: struct {
    groups: [4]u16le,
    code: [PART_CODE]byte,
    seats: [dynamic]Mount,
	switches, initial: u32,
	rom: []byte,
	hint: [PANEL_HINT]byte,
	stock_density:f32,
    stock_origin,stock_color: [3]f32,
}

Actor :: struct {
	id, kind, flags, first, count: u32,
	values: [4][3]f32,
	target, mode, role: []byte,
	path: [][4]f32,
	follow: u32,
	peripheral: Peripheral,
}

Batch :: struct {
	texture, owner: u32,
	prototype: u32,
	translation: [3]f32,
	projected: bool,
	layer_scale: f32,
	vertices, indices, relight, image: []byte,
	sweep: []byte,
	sweep_vertices, sweep_indices, sweep_faces: int,
	field, first, rows, columns: u32,
}

// A moving actor can share immutable vertices while retaining its own pose.
// Writable plate, scrap, socket and trace packets need independent residency.
rigid :: proc(owner: u32) -> bool {
	if owner & 65535 < 2 { return false }
	switch owner >> 16 {
	case 0, GANTRY, CARRIAGE, TOOL: return true
	}
	return false
}

Room :: struct {
	screen: [4]f32,
	grade: u32,
	wear_width: u32,
	wear: []byte,
	sky_only: bool,
	mode: []byte,
	actors: []Actor,
	wires, markers: []byte,
	groups: [][]byte,
	palette: []byte,
	field_count: int,
	batches: []Batch,
	faces: int,
	fields: [][]byte,
	sun: [4]byte,
	lighting, contacts: []byte,
}

Limits :: struct {
	slots, vertices, indices, print_stride: int,
	frame_bytes, scratch: int,
}

Layout :: struct {
	size, frame, instances, triangles: int,
	// Static packets stream across ticks. Relighting and draws are atomic.
	largest_packet, live_frame: int,
	terrain_upload, sweep_upload, sweep_bytes, sweep_faces: int,
	print_images, print_bytes, relit: int,
}

Room_Error :: enum u32 { None, Invalid, Split, Print, Actor, Material }

@(private)
write_actor :: proc(w: ^Writer, a: ^Actor, actors: []Actor) -> bool {
	word(w, a.id)
	word(w, a.kind)
	word(w, a.flags)
	word(w, a.first)
	word(w, a.count)
	for row in a.values {
		for x in row {
			if math.is_nan(x) || math.is_inf(x) { return false }
			number(w, x)
		}
	}
	if !name(w, a.target) { return false }
	switch a.kind {
	case 1: // travel
		return name(w, a.mode) && name(w, a.role)
	case 7: // panel
		if a.flags & PANEL_BUS != 0 {
			p := &a.peripheral
			word(w,p.switches)
			word(w,p.initial)
			word(w,u32(len(p.rom)))
			emit(w,p.hint[:])
            if grouped(a.flags) { emit(w,(cast([^]byte)&p.groups)[:8]) }
			if a.flags & PANEL_GANTRY != 0 {
				for x in p.stock_origin { number(w,x) }
				for x in p.stock_color { number(w,x) }
                number(w,p.stock_density)
                emit(w,p.code[:])
                for &seat in p.seats {
                    emit(w,seat.code[:])
                    word(w,seat.channel)
                    for x in seat.origin { number(w,x) }
                    for axis in seat.basis { for x in axis { number(w,x) } }
                    for x in seat.size { number(w,x) }
                    for x in seat.bolts { number(w,x) }
                    for x in seat.paint { number(w,x) }
                    number(w,seat.density)
                }
			}
			emit(w,p.rom)
		}
	case 8: // path
		word(w, u32(len(a.path)))
		for point in a.path {
			for x in point { number(w, x) }
		}
	case 9: // follow
		if u64(a.follow) >= u64(len(actors)) || actors[a.follow].kind != 8 { return false }
		word(w, a.follow)
	}
	return true
}

@(private)
prefix :: proc(w: ^Writer, r: ^Room) -> Room_Error {
	if len(r.wires)%WIRE_BYTES != 0 || len(r.palette)%8 != 0 || r.grade > 255 ||
	   len(r.batches) > 65535 || r.faces < 0 || r.field_count < 0 { return .Invalid }
	flags := u32(len(r.batches)) | (r.grade<<16) | ROOM_GROUND | ROOM_SUN
	if r.sky_only { flags |= 0x8000_0000 }
	if len(r.wear)!=0 { flags |= ROOM_WEAR }
	word(w, 0x4152_4246) // FBRA
	for x in r.screen { number(w, x) }
	word(w, u32(len(r.actors)))
	word(w, flags)
	word(w, u32(r.faces))
	word(w, u32(len(r.wires)/WIRE_BYTES))
	word(w, u32(len(r.markers)))
	if !name(w, r.mode) { return .Invalid }
	for &a in r.actors {
		if !write_actor(w, &a, r.actors) { return .Actor }
	}
	emit(w, r.wires)
	emit(w, r.markers)
	if len(r.wear)!=0 {
		if r.wear_width==0 || len(r.wear)%int(r.wear_width)!=0 || u64(len(r.wear))>u64(max(u32)) { return .Invalid }
		word(w,r.wear_width)
		word(w,u32(len(r.wear)))
		emit(w,r.wear)
	}
	word(w, u32(len(r.groups)))
	for rows in r.groups {
		if len(rows)%48 != 0 { return .Invalid }
		word(w, u32(len(rows)/48))
		emit(w, rows)
	}
	word(w, u32(len(r.palette)/8))
	emit(w, r.palette)
	word(w, u32(r.field_count))
	return .None
}

// The same routine counts and writes. Opaque vertex and index lanes have
// already been serialized by geometry generation. Never cast a record to bytes.
@(private)
mesh :: proc(w: ^Writer, r: ^Room, slot: int, lim: Limits, totals: ^Layout) -> Room_Error {
	b := &r.batches[slot-1]
	tex, owner, value := b.texture, b.owner, u32(0)
	nv, ni := len(b.vertices)/36, len(b.indices)/4
	if len(b.vertices)%36 != 0 || len(b.indices)%4 != 0 || len(b.relight)%12 != 0 { return .Invalid }
	strip, sweep := b.rows != 0, len(b.sweep) != 0
	if strip || sweep {
		if nv != 0 || ni != 0 || len(b.image)+len(b.relight) != 0 || (strip && sweep) { return .Invalid }
	}
	if strip {
		if u64(b.field) >= u64(r.field_count) || b.columns == 0 { return .Invalid }
		if u64(b.columns) >= u64(lim.vertices) || u64(b.rows) >= u64(lim.vertices) ||
		   u64(b.columns)*u64(b.rows) > u64(lim.indices)/6 { return .Split }
		nv = (int(b.columns)+1)*(int(b.rows)+1)
		ni = int(b.columns)*int(b.rows)*6
		owner = FIELD_MESH+b.field
	} else if sweep {
		nv, ni = b.sweep_vertices, b.sweep_indices
		value = u32(len(b.sweep))
		if owner >= DRAPE_MESH && owner < FIELD_MESH {
			owner = DRAPE_MESH+(owner-DRAPE_MESH)/STRIP_BUDGET
		} else {
			owner = SWEEP_MESH
		}
	} else {
		if b.projected { tex |= PROJECTED }
		if tex == INPUT_IMAGE {
			if len(b.image)!=IMAGE_PATH || b.image[0]==0 || b.image[IMAGE_PATH-1]!=0 || len(b.relight)!=0 || b.layer_scale!=0 {return .Material}
		} else if len(b.image)>0 && b.projected && b.owner==1 {
			if len(b.relight)!=0 || u64(len(b.image))>=LIGHTMAP { return .Material }
			value = LIGHTMAP | u32(len(b.image))
		} else if len(b.image) > 0 {
			if b.layer_scale != 0 || len(b.relight) > 0 || len(b.image)%lim.print_stride != 0 { return .Material }
			if len(b.image) > lim.frame_bytes-112 { return .Print }
			value = u32(len(b.image)/lim.print_stride)
			totals.print_images += 1
			totals.print_bytes += len(b.image)
		} else if b.layer_scale != 0 {
			if len(b.relight) > 0 || !(b.layer_scale > 0 && b.layer_scale < 1e10) { return .Material }
			owner, value = 0, transmute(u32)b.layer_scale
		} else {
			value = u32(len(b.relight)/12)
			totals.relit += len(b.relight)/12
		}
	}

	if nv < 0 || ni < 0 || nv > lim.vertices || ni > lim.indices { return .Split }
	// Zero vertices followed by an earlier slot and an xyz translation.
	if b.prototype != 0 {
		if b.prototype >= u32(slot) || !rigid(owner) || strip || sweep || value != 0 { return .Invalid }
		src := &r.batches[b.prototype-1]
		if src.prototype != 0 || !rigid(src.owner) || len(src.relight) != 0 { return .Invalid }
		word(w, tex)
		word(w, owner)
		word(w, 0)
		word(w, mesh_id(slot))
		word(w, 0)
		word(w, b.prototype)
		for x in b.translation { number(w,x) }
		totals.instances += 1
		totals.frame += 80
		totals.live_frame += 128
		totals.triangles += ni/3
		return .None
	}
	upload := (20+nv*36+ni*4+15) &~ 15
	totals.largest_packet = max(totals.largest_packet,upload)
	if len(b.relight) > 0 { totals.live_frame += upload }
	if strip {
		totals.terrain_upload += upload
	} else if sweep {
		totals.sweep_upload += upload
		totals.sweep_bytes += len(b.sweep)
		totals.sweep_faces += b.sweep_faces
	} else {
		totals.frame += upload
	}
	n := 1
	if owner >= INSTANCE_GROUP && owner < 0x1800_0000 {
		group := int(owner-INSTANCE_GROUP)
		if group >= len(r.groups) { return .Invalid }
		n = len(r.groups[group])/48
	}
	totals.frame += 32+48*n
	totals.live_frame += 80+48*n
	totals.instances += n
	totals.triangles += ni/3

	word(w, tex)
	word(w, owner)
	word(w, value)
	word(w, mesh_id(slot))
	word(w, strip ? b.first : u32(nv))
	word(w, strip ? b.rows : u32(ni))
	emit(w, b.sweep)
	emit(w, b.vertices)
	emit(w, b.indices)
	emit(w, b.relight)
	emit(w, b.image)
	return .None
}

plan :: proc(r: ^Room, lim: Limits, sizes: []int) -> (layout: Layout, err: Room_Error) {
	if len(sizes) != len(r.batches)+1 || lim.slots <= 0 || lim.print_stride <= 0 ||
	   lim.vertices <= 0 || lim.indices <= 0 { return {}, .Invalid }
	if len(r.batches) > lim.slots { return {}, .Split }
	layout.frame, layout.live_frame = lim.scratch, lim.scratch
	w: Writer
	err = prefix(&w, r)
	if err != nil { return }
	if w.used < 0 { return {}, .Invalid }
	sizes[0] = w.used
	for _, i in r.batches {
		at := w.used
		err = mesh(&w, r, i+1, lim, &layout)
		if err != nil { return }
		if w.used < 0 { return {}, .Invalid }
		sizes[i+1] = w.used-at
	}
	for page in r.fields { emit(&w, page) }
	emit(&w, r.sun[:])
	emit(&w, r.lighting)
	emit(&w, r.contacts)
	if w.used < 0 { return {}, .Invalid }
	layout.size = w.used
	return
}

write_section :: proc(dst: []byte, r: ^Room, lim: Limits, slot: int) -> bool {
	if slot < 0 || slot > len(r.batches) || slot > lim.slots || lim.print_stride <= 0 { return false }
	w := Writer{dst = dst}
	ignored: Layout
	err := slot == 0 ? prefix(&w, r) : mesh(&w, r, slot, lim, &ignored)
	return err == nil && w.used == len(dst)
}

// The contiguous form uses the very same prefix and slots as a paged preview.
write_room :: proc(dst: []byte, r: ^Room, lim: Limits) -> bool {
	if len(r.batches) > lim.slots || lim.print_stride <= 0 { return false }
	w := Writer{dst = dst}
	ignored: Layout
	if prefix(&w, r) != nil { return false }
	for page in r.fields { emit(&w, page) }
	for _, i in r.batches {
		if mesh(&w, r, i+1, lim, &ignored) != nil { return false }
	}
	emit(&w, r.sun[:])
	emit(&w, r.lighting)
	emit(&w, r.contacts)
	return w.used == len(dst)
}
