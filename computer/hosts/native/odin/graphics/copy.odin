package graphics

// An image write into a caller's buffer must preserve every byte between
// rows and planes. Some drivers use a whole-span staging copy, even when
// aligned. Route gapped writes through the same packer as unaligned rows.
Copy_Plan :: struct {
    bytes: u64,
    pitch, rows: u32,
    params: [2][4]u32,
    groups: [3]u32,
    stage: bool,
}

copy_plan :: proc(c: ^Transfer, source_buffer, target_buffer, download: bool) -> (p: Copy_Plan, ok: bool) {
    if c.src==0 { return {},download }
    if c.row_bytes==0 || c.block_rows==0 || c.depth==0 || c.rows<c.block_rows || c.pitch<c.row_bytes { return {},false }
    rows := u64(c.block_rows)*u64(c.depth)
    if rows>u64(max(u32)) || c.row_bytes>max(u32)-255 { return {},false }
    p.rows = u32(rows)
    alignment := u32(4) if download && rows==1 else u32(256)
    p.pitch = (c.row_bytes+alignment-1)&~(alignment-1)
    p.bytes = u64(p.pitch)*rows
    if download || source_buffer==target_buffer { return p,true }
    base := c.from if source_buffer else c.to
    gaps := (rows>1 && c.pitch!=c.row_bytes) || (c.depth>1 && c.rows!=c.block_rows)
    p.stage = (!source_buffer && gaps) || c.pitch%256!=0 || base%4!=0
    if p.stage {
        p.params[u32(!source_buffer)] = {base,c.pitch,c.rows,c.row_bytes}
        p.params[u32(source_buffer)] = {0,p.pitch,c.block_rows,c.row_bytes}
        p.groups = {p.pitch/256,c.block_rows,c.depth}
    }
    return p,true
}
