package audio

// Durable panel data. The catalog owns processor identity.
PATCH_SCHEMA :: 0x31505344 // DSP1
Controls :: struct {
    enabled: bool,
    knobs: [3]u8,
    pattern: Sweep_Pattern,
}

instruction :: proc(c: Controls, index: u32) -> u32 {
    switch index {
    case 0: return u32(c.enabled)<<8
    case 1: return u32(c.knobs.x) | u32(c.knobs.y)<<8 | u32(c.knobs.z)<<16
    case 2,3,4:
        v:u32
        for i in 0..<8 { v |= u32(c.pattern[int(index-2)*8+i]&15)<<uint(i*4) }
        return v
    }
    return 0
}

decode_patch :: proc(words:[5]u32) -> (c:Controls, ok:bool) {
    // Older panel checkpoints stored a processor tag in the low byte.
    if words[0]&~u32(0x1ff)!=0 || words[1]>>24!=0 { return }
    c.enabled=words[0]&256!=0
    for &v,i in c.knobs {
        v=u8(words[1]>>uint(i*8))
        if v>100 { return }
    }
    for &v,i in c.pattern { v=u8(words[2+i/8]>>uint(i%8*4))&15 }
    ok=true
    return
}

// A cart opting in supplies its own FGS1 snapshot as the processor asset.
// Word 2 is its document revision. Knobs remain ordinary control changes.
CHECKPOINT_ASSET :: u32(1)<<31

// A document producer publishes a checkpoint without scheduling a processor.
// The consumer names its borrowed input in the low byte, plus one.
DOCUMENT_ONLY :: u32(1)<<30
BORROW_DOCUMENT :: u32(1)<<29
