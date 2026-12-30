package outline

// Borrowed until the next glyph lookup. Coordinates are in native font units.
Curve :: struct {
	op: enum u32 { Move, Line, Quad, Cubic, Close },
	points: [3][2]f32,
}
