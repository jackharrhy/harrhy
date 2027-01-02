package material

import "core:fmt"
import "core:mem"

// The shader reads four header rows followed by zero or more detail
// images. A pair of texture IDs identifies one shared row of detail.
Pair :: [3]u32

rows :: proc(table: []Coating, unique: []Pair, slots: []byte) -> int {
	count := 0
	for coat, i in table {
		if coat.maps == {} { continue }
		j := 0
		for j < count && unique[j] != coat.maps { j += 1 }
		if j == count {
			unique[j] = coat.maps
			count += 1
		}
		slots[i] = byte(j)
	}
	return count
}

Limits :: struct {
	side, upload, edge, file: int,
}

layout :: proc(sheets: [][]Coating, limits: Limits, ends: []u32) -> string {
	side := limits.side
	if side <= 0 || side > limits.edge || len(ends) != len(sheets) { return "invalid material sheet dimensions" }
	pairs := make([]Pair, side)
	slots := make([]byte, side)
	total := 0
	for coats, i in sheets {
		if len(coats) > side { return "too many finishes for one sheet" }
		count := rows(coats, pairs, slots)
		if count > 256 { return "finish detail index exceeds one byte" }
		// The cart adds the albedo and both of its wrap rows at upload time.
		height := 5+(count+1)*(side+2)
		size := 4*side*height
		if size+64 > limits.upload || height > limits.edge {
			return fmt.aprintf("material sheet %d cannot fit one upload (%d bytes)", i+1, size)
		}
		total += size-4*side*(side+2)
		if total > limits.file || u64(total) > u64(max(u32)) { return "finish maps exceed the cart file grant" }
		ends[i] = u32(total)
	}
	return ""
}

write :: proc(sheets: [][]Coating, maps: [][]byte, side: int, out: []byte, last_is_white := true) -> bool {
	if side <= 0 { return false }
	stride := 4*side
	for image in maps {
		if image != nil && len(image) != stride*side { return false }
	}
	pairs := make([]Pair, side)
	slots := make([]byte, side)
	at := 0
	for coats, tile in sheets {
		if len(coats) > side || len(out)-at < 5*stride { return false }
		mem.zero_slice(slots)
		count := rows(coats, pairs, slots)
		if count > 256 { return false }
		header := out[at:at+5*stride]
		mem.zero_slice(header)
		for &c, i in coats {
			p := i*4
			v := transmute(u32)c.scale
            // Explicit UV models do not tile by world scale. Zero marks
            // packed normal XY, linear roughness and metallic. Negative
            // selects a separately streamed albedo and resident detail.
            if c.metal_rough { v = 0 }
			for k in 0..<4 { header[p+k] = byte(v>>uint(8*k)) }
			copy(header[stride+p:], c.pbr[:])
			copy(header[2*stride+p:], c.detail[:])
			white := last_is_white && tile+1 == len(sheets)
			header[2*stride+p+3] = byte(c.maps[0] != 0) | byte(c.maps[1] != 0)<<1 | byte(white)<<2 | c.plies<<3
			copy(header[3*stride+p:], c.tint[:])
			// Unmapped stock has no detail row. On the white sheet its byte identifies the
			// procedural field (0 = none); on textured sheets 255 marks "no detail row".
			header[3*stride+p+3] = (c.recipe if white else (c.recipe if c.recipe != 0 else 255)) if c.maps == {} else slots[i]
			copy(header[4*stride+p:], c.emissive[:])
		}
		at += len(header)
		for pair in pairs[:count] {
			if len(out)-at < stride*(side+2) { return false }
			for id in pair {
				if int(id) > len(maps) || (id != 0 && maps[id-1] == nil) { return false }
			}
			// Pack normal XY, roughness R and optional emissive mask R. Missing channels are neutral.
			for p := 0; p < stride*side; p += 4 {
				q := at+stride+p
				out[q], out[q+1], out[q+2], out[q+3] = 128, 128, 128, 255
				if pair[0] != 0 {
					image := maps[pair[0]-1]
					out[q], out[q+1] = image[p], image[p+1]
				}
				if pair[1] != 0 { out[q+2] = maps[pair[1]-1][p] }
				if pair[2] != 0 { out[q+3] = maps[pair[2]-1][p] }
			}
			copy(out[at:at+stride], out[at+stride*side:])
			at += stride*(side+1)
			copy(out[at:at+stride], out[at-stride*side:])
			at += stride
		}
	}
	return at == len(out)
}
