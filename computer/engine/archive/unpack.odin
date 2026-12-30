// A room starts with a fixed header and ends with its contact table.
// Decode geometry backwards in the same bank. The caller lends a disjoint
// upload buffer for one block, so the decoder never owns a second room.
package archive

import lz4 "core:compress/lz4"
import le "core:encoding/endian"

HEADER :: 72
PACKED_HEADER :: HEADER + 8
BLOCK :: 256 * 1024
COLUMN_BYTES :: 36 // One mesh vertex. The final row can be short.
BY_COLUMNS :: u32(1<<31)

unpack :: proc(bank: []u8, size: u32, scratch: []u8) -> i32 {
    if len(bank) > 0x7fffffff { return 0 }
    capacity := u32(len(bank))
    if size < HEADER || size > capacity { return 0 }
    if bank[27] & 0x10 == 0 { return i32(size) }
    if size < PACKED_HEADER || len(scratch) < BLOCK { return 0 }

    // The two offsets are the start of the contacts before and after expansion.
    packed_end, _ := le.get_u32(bank[HEADER:], .Little)
    raw_end, _ := le.get_u32(bank[HEADER+4:], .Little)
    if packed_end < PACKED_HEADER || packed_end > size || raw_end <= packed_end || raw_end > capacity {
        return 0
    }
    tail := size - packed_end
    if tail > capacity - raw_end { return 0 }
    copy(bank[raw_end:raw_end+tail], bank[packed_end:size])

    packed, raw := int(packed_end), int(raw_end)
    for raw > HEADER {
        if packed < PACKED_HEADER + 4 { return 0 }
        packed -= 4
        stored, _ := le.get_u32(bank[packed:], .Little)
        columns := stored & BY_COLUMNS != 0
        stored &~= BY_COLUMNS
        n := (raw - HEADER - 1) % BLOCK + 1
        if stored == 0 || stored > u32(n) || int(stored) > packed - PACKED_HEADER { return 0 }

        packed -= int(stored)
        raw -= n
        // A write must leave all unread blocks intact, including their lengths.
        if raw == HEADER {
            if packed != PACKED_HEADER { return 0 }
        } else if packed > raw {
            return 0
        }
        src := bank[packed:packed+int(stored)]
        dst := bank[raw:raw+n]
        if len(src) == n {
            if columns { return 0 }
            copy(dst, src)
        } else {
            written, err := lz4.decompress_block_to_slice(scratch[:n], src)
            if err != nil || written != n { return 0 }
            if columns {
                at := 0
                for col in 0..<COLUMN_BYTES {
                    for j := col; j < n; j += COLUMN_BYTES {
                        dst[j] = scratch[at]
                        at += 1
                    }
                }
            } else {
                copy(dst, scratch[:n])
            }
        }
    }
    bank[27] &~= 0x10
    return i32(raw_end + tail)
}
