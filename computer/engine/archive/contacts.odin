package archive

// An index of 65535 still fits in sixteen bits.
contact_stride :: proc(points: u32) -> u32 {
	return points <= 65536 ? 2 : 4
}
