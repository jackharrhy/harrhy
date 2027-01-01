#+build !freestanding
package composition
import source "../../core/media/song"

import "core:testing"

@(test)
pattern_round_trip :: proc(t: ^testing.T) {
	// Two orders share a physical pattern. The second pattern is empty.
	// A header extension and opaque tail must survive a change in packed size.
	raw: [367]u8
	copy(raw[:17], transmute([]u8)string("Extended Module: "))
	raw[58], raw[59] = 4, 1
	raw[60], raw[61] = 20, 1
	raw[64], raw[68], raw[70] = 2, 2, 2
	raw[72] = 2
	raw[336], raw[341], raw[343], raw[345] = 10, 1, 6, 42
	copy(raw[346:], []u8{1, 2, 0x55, 0x7c, 0xa5, 0x80})
	raw[352], raw[357] = 9, 1
	copy(raw[361:], []u8{11, 12, 13, 14, 15, 16})
	doc, size := scan(raw[:])
	if !testing.expect(t, size>0 && doc.count == 2) {return}
	cells: [2]Cell
	testing.expect(t, source.xm_cells(raw[:], span(&doc,0), cells[:]))
	testing.expect(t, cells[0] == Cell{1, 2, 0x55, 0x7c, 0xa5})
	cells[1][0] = 97
	data := source.xm_write(raw[:], span(&doc,0), cells[:])
	defer delete(data)
	edited, valid := scan(data)
	if !testing.expect(t, valid>0 && len(data) == len(raw) + 1) {return}
	testing.expect(t, string(data[:343]) == string(raw[:343]) && data[345] == 42)
	testing.expect(t, string(data[span(&edited,1).header:]) == string(raw[352:]))
	check: [2]Cell
	testing.expect(t, source.xm_cells(data, span(&edited,0), check[:]) && check == cells)
	testing.expect(t, source.xm_cells(data, span(&edited,1), check[:]) && check == [2]Cell{})
	// Truncate a field inside a packed cell, then truncate the pattern header.
	data[span(&edited,0).end-2] = 0x83
	testing.expect(t, !source.xm_cells(data, span(&edited,0), check[:]))
	_, accepted := scan(data[:span(&edited,1).header+8])
	testing.expect(t, accepted==0)
}

@(test)
shared_field_addresses :: proc(t: ^testing.T) {
	raw: [353]byte
	copy(raw[:17], transmute([]byte)string("Extended Module: "))
	raw[58], raw[59] = 4, 1
	raw[60], raw[61] = 20, 1
	raw[64], raw[68], raw[70] = 2, 2, 1
	raw[336], raw[341], raw[343], raw[345] = 10, 1, 4, 42
	copy(raw[346:], []byte{0x98, 0x7c, 0xa5, 0x80, 11, 12, 13})
	_, size := scan(raw[:])
	dense: [359]byte
	if !testing.expect(t, size == len(dense)) {return}
	_, short := scan(raw[:], dense[:size-1])
	testing.expect(t, short == 0)
	_, written := scan(raw[:], dense[:])
	doc, valid := scan(dense[:], dense = true)
	if !testing.expect(t, written == size && valid == size) {return}
	testing.expect(t, dense[345] == 42 && string(dense[doc.tail:]) == string(raw[350:]))
	testing.expect(t, cells(&doc, 0)[0] == Cell{0, 0, 0, 0x7c, 0xa5})
	high := Address{255, 255, 31, 4}
	testing.expect(t, address(key(high)) == high)
	i := offset(&doc, {pattern(&doc, 1), 0, 1, 0})
	k, ok := locate(&doc, i)
	testing.expect(t, ok && address(k) == Address{0, 0, 1, 0})
	dense[i] = 97
	testing.expect(t, cells(&doc, pattern(&doc, 0))[1][0] == 97)
	_, tail := locate(&doc, doc.tail)
	testing.expect(t, !tail && offset(&doc, {0, 0, 2, 0}) == -1)
	dense[i] = 98
	_, invalid := scan(dense[:], dense = true)
	testing.expect(t, invalid == 0)
	raw[349] = 0x81
	_, truncated := scan(raw[:], dense[:])
	testing.expect(t, truncated == 0)
}

@(test)
four_fields_can_fill_five_bytes :: proc(t: ^testing.T) {
	// Mask, pitch, volume, effect and argument. The instrument is absent.
	raw := [5]byte{0x9d, 24, 0x10, 0x0f, 7}
	doc := Document{data = raw[:], count = 1, tail = 5, tracks = 1}
	doc.height[0] = 1
	scratch: [1]Cell
	row := cells(&doc, 0, scratch[:])
	testing.expect(t, len(row) == 1 && row[0] == Cell{24, 0, 0x10, 0x0f, 7})
	testing.expect(t, raw[0] == 0x9d)
}
