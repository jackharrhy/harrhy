package sheetlayout

// Origin of the first texel inside the wrap gutter for a cooked layer.
origin :: proc(side, count, layer, width: u32) -> (x, y: u32) {
	if width == side { return 0, 6+layer*(side+2) }
	rows := side/2
	for n := side; n > 1; n /= 2 { rows += 2 }
	y = 6+count*(side+2)+layer*rows
	if width == side/2 { return 1, y }
	for n := side/4; n > width; n /= 2 { y += n+2 }
	return side/2+3, y
}
