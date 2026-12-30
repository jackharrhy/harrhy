package native

import "base:runtime"
import "core:hash"
import s "../silicon"

@(export)
fb_dac_new :: proc "c"(rate:f32, capacity:int) -> ^s.DAC {
    context = runtime.default_context()
    d := new(s.DAC)
    d.rate = rate
    d.samples = make([][2]f32,capacity)
    return d
}

@(export)
fb_dac_free :: proc "c"(d:^s.DAC) {
    context = runtime.default_context()
    delete(d.samples)
    free(d)
}

@(export)
fb_dac_packet :: proc "c"(d:^s.DAC,p:[]byte) {
    context = runtime.default_context()
    s.audio_packet(d,p)
}

@(export)
fb_dac_render :: proc "c"(d:^s.DAC,out:[]f32,drain,stereo:bool) -> int {
    context = runtime.default_context()
    return s.render(d,out,drain,stereo)
}

@(export)
fb_dac_scope :: proc "c"(d:^s.DAC,out:[]i32) -> f32 {
    context = runtime.default_context()
    for &v,i in out { v = i32(d.scope[(int(d.position)+i)&127]) }
    return min(1,max(abs(d.last),0.35 if d.remaining > 0 else 0))
}

@(export)
fb_crt_palette :: proc "c"(palette:^s.Palette) {
    context = runtime.default_context()
    for &px,i in palette { px = s.rgb332(u8(i)) }
}

@(export)
fb_crt_packet :: proc "c"(w,h:int, pixels:[]s.Pixel, palette:^s.Palette, data:[]byte) -> bool {
    context = runtime.default_context()
    if w <= 0 || h <= 0 || len(pixels)/w != h { return false }
    return s.video_packet({w,h,pixels,palette},data)
}

@(export)
fb_crt_rect :: proc "c"(w,h:int, pixels:[]s.Pixel, x,y,dx,dy:i32, rgb:^s.Pixel) -> bool {
    context = runtime.default_context()
    if w <= 0 || h <= 0 || len(pixels)/w != h { return false }
    return s.rectangle({w,h,pixels,nil},int(x),int(y),int(dx),int(dy),rgb^)
}

@(export)
fb_board_latch :: proc "c"(b: ^s.Board) {
    context = runtime.default_context()
    s.latch(b.chips,b.cpus[:])
}

@(export)
fb_link_transmit :: proc "c"(link:^s.Link, p:[]byte, frame:u32) -> bool {
    context = runtime.default_context()
    return s.transmit(link,p,frame)
}

Flash_Probe :: struct {
    reads,writes,syncs:u64,
    sequence,checksum:u32,
    dirty:u16,
    busy,lock:u8,
    rx,tx:u32,
}

@(export)
fb_flash_new :: proc "c"(disk:[]byte,stream:bool) -> ^s.Flash {
    context = runtime.default_context()
    f := new(s.Flash)
    s.flash_init(f,disk,stream)
    f.committed = nil
    return f
}

@(export)
fb_flash_free :: proc "c"(f:^s.Flash) {
    context = runtime.default_context()
    s.flash_destroy(f)
    free(f)
}

@(export)
fb_flash_step :: proc "c"(f:^s.Flash,mode:u32, disk,p,out:[]byte,pins:u32,probe:^Flash_Probe) -> int {
    context = runtime.default_context()
    if len(disk) != len(f.staged) { return 0 }
    f.committed = disk
    defer { f.committed = nil }
    n := 0
    switch mode {
    case 0: f.heavy = false
    case 1:
        if f.busy > 0 { f.busy -= 1 }
        f.heavy = false
    case 2: s.power_loss(f)
    case 3: n = s.flash_request(f,p,out,pins&1!=0)
    }
    probe^ = {f.reads,f.writes,f.syncs,f.sequence,f.checksum,f.dirty,
              f.busy,f.lock,u32(len(f.rx)),u32(len(f.tx))}
    return n
}

@(export)
fb_rx_free :: proc "c"(p:[]byte,wrapping:bool) -> int {
    context = runtime.default_context()
    n,_ := s.space(p,wrapping)
    return n
}

@(export)
fb_rx_overflow :: proc "c"(p:[]byte,wrapping:bool) {
    context = runtime.default_context()
    s.overflow(p,wrapping)
}

@(export)
fb_rx_push :: proc "c"(p:[]byte,wrapping:bool,port:u16,payload:[]byte,stats:^s.Stats) -> bool {
    context = runtime.default_context()
    return s.receive(p,wrapping,port,payload,stats)
}

@(export)
fb_tx_spans :: proc "c"(p:[]byte,wrapping:bool,base:int,out:[]s.Span,stats:^s.Stats) -> int {
    context = runtime.default_context()
    return s.inspect(p,wrapping,base,out,stats)
}

@(export)
fb_tx_finish :: proc "c"(p:[]byte,wrapping:bool) {
    context = runtime.default_context()
    s.drain(p,wrapping)
}

@(export)
fb_rom_reply :: proc "c"(data:[]byte,rev:u32,p,out:[]byte) -> int {
    context = runtime.default_context()
    return s.rom_request(data,rev,p,out)
}

@(export)
fb_board_crc :: proc "c"(data:[]byte) -> u32 {
    return hash.crc32(data)
}
