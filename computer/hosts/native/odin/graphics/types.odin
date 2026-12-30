// Input is a view from the committed FE transaction walker. Offsets are
// relative to the immutable transaction, never guest pointers. An emission
// borrows those bytes until the caller copies them into a frame.
package graphics

Opcode :: enum u32 {
	Rgba = 1,
	Mesh = 2,
	Instances = 3,
	Triangles = 4,
	Audio = 5,
	Camera = 7,
	Property = 8,
	Indexed = 13,
	Slab = 14,
	Surface = 15,
	World = 19,
	Intent = 20,
	Work = 32,
	Target = 33,
	Run = 34,
	Buffer = 35,
	Copy = 36,
	View = 37,
	Query = 38,
	Image = 39,
	Scene = 40,
}

Command :: struct {
	op: u32,
	u: [6]u32,
	f: [10]f32,
	off, len: [3]u32,
	block, live: u32,
}

Kind :: enum u32 {
	None, Create, Surface, Destroy, Mesh, Instances, Camera, Event, Work, Pressure,
	Close, Relative, Text_Input, Focus, Query, Image, Pass, Buffer, Triangles, Rgba,
	Rows, Indexed, Audio, Clipboard, Route, Preset,
}
Slice :: struct { layers, plane, kind: u32 }
Face :: struct { compare, fail, depth_fail, pass: byte }
Blend :: struct { write_mask: byte, color, alpha: [3]byte }
Pipeline :: struct {
	format, compare, depth_write, read_mask, write_mask: byte,
	depth_bias, depth_bias_slope: i8,
	front, back: Face,
	colors: [8]Blend,
	blend_constant: bool,
}
State :: struct {
	pipeline: Pipeline,
	reference, clear_stencil: u8,
	clear_depth: f32,
	constant: [4]f32,
	clear_rgba8: u32,
}
View :: struct {
	state: State,
	viewport, scissor: [4]u32,
	depth: [2]f32,
	active, has_state: bool,
}
Run :: struct {
	samplers: [2]u16,
	groups: [3]u32,
	primitive: u32,
	geometry: [4]u32,
	arguments: [3]u32,
	program: u32,
	inputs: [2]u32,
	args: [4]f32,
	active, indirect, has_groups, has_geometry, has_arguments: bool,
}
Transfer :: struct {
	z: [2]u32,
	depth, pitch, rows: u32,
	levels: [2]u32,
	block_rows, row_bytes, src, from, to: u32,
	active: bool,
}
Store :: struct { id, level, plane: u32, active, discard: bool }
Readback :: struct { tag, timed, bytes: u32, active: bool }

Pass :: struct {
	id: u32,
	size: [2]u32,
	layout, first, target_count: u32,
	clear: [4]f32,
	store: Store,
	slice: Slice,
	transfer: Transfer,
	run: Run,
	clears, more: bool,
}

Draw :: struct {
	view: View,
	run: Run,
	indices: [3]u32,
	scene_lighting: [4]u32,
	slice: Slice,
	first, count, layers, flags: u32,
	target, indexed: bool,
}

Output :: struct {
	kind: Kind,
	id, resource: u32,
	origin, size: [2]u32,
	data, extra: []byte,
	pass: Pass,
	draw: Draw,
	readback: Readback,
	camera: [9]f32,
	work, projection: [80]byte,
	fraction: f32,
	has_projection, patch, mips: bool,
	reads: [4]u32,
	plan: Plan,
}

Frame :: struct {
	view: View,
	run: Run,
	scene_lighting: [4]u32,
	repeat, remaining, draws, vertices: u32,
	colors, commands: u32,
	active, implicit, has_pass: bool,
}

@(private)
tag :: proc(op: u32) -> string {
	#partial switch Opcode(op) {
	case .Rgba: return "TEX_RGBA8"
	case .Mesh: return "MESH_UP"
	case .Instances: return "DRAW_INST"
	case .Triangles: return "TRIS"
	case .Audio: return "AUDIO_PCM"
	case .Camera: return "SET_CAM"
	case .Property: return "UI_PROP"
	case .Indexed: return "TEX_IDX8"
	case .Slab: return "VEC_SLAB"
	case .Surface: return "SURFACE"
	case .World: return "WORLD_EV"
	case .Intent: return "INTENT"
	case .Work: return "GPU_WORK"
	case .Target: return "GPU_TARGET"
	case .Run: return "GPU_RUN"
	case .Buffer: return "GPU_BUFFER"
	case .Copy: return "GPU_COPY"
	case .View: return "GPU_VIEW"
	case .Query: return "GPU_QUERY"
	case .Image: return "GPU_IMAGE"
	case .Scene: return "GPU_SCENE"
	}
	return "FE_CMD"
}
