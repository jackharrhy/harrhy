package formats

import "core:testing"

@(test)
pakfile_entries :: proc(t: ^testing.T) {
	// Local ZIP header followed by a final raw DEFLATE block containing "abc".
	bytes := [38]byte{0 = 'P', 1 = 'K', 2 = 3, 3 = 4, 30 = 1, 31 = 3,
	                  33 = 252, 34 = 255, 35 = 'a', 36 = 'b', 37 = 'c'}
	z := Zip_Mount{data = bytes[:], entries = make(map[string]Zip_Entry)}
	defer delete(z.entries)
	entry := Zip_Entry{method = 8, comp_size = 8, raw_size = 3}
	z.entries["test"] = entry
	data, ok := zip_read(&z, "TEST")
	defer delete(data)
	testing.expect(t, ok && string(data) == "abc")

	for size in ([2]u32{2, 4}) {
		entry.raw_size = size
		z.entries["test"] = entry
		_, read := zip_read(&z, "test")
		testing.expect(t, !read)
	}
	z.entries["test"] = Zip_Entry{method = 8, comp_size = 7, raw_size = 3}
	_, truncated := zip_read(&z, "test")
	testing.expect(t, !truncated)

	z.entries["test"] = Zip_Entry{method = 0, comp_size = 8, raw_size = 8}
	stored, found := zip_read(&z, "test")
	defer delete(stored)
	testing.expect(t, found && string(stored) == string(bytes[30:]))
	z.entries["test"] = Zip_Entry{method = 0, comp_size = 8, raw_size = 9}
	_, mismatched := zip_read(&z, "test")
	testing.expect(t, !mismatched)
}
