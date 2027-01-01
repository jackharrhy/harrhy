// Display-side adapter for a monitor.kernel(spectrum.N) pass-through cart.
// The shader gets a single RGBA8 row. R is band magnitude, GB stereo waveform
// biased by 0.5, A the peak across the window. No GPU work on the audio clock.
package visualizer

import "computer:draw"
import "computer:spectrum"
import fe "computer:posix"
import "core:math"

Signal :: struct {
    analysis:spectrum.Analysis,
    reader:fe.Reader,
    buffer:[fe.PAGE_HEADER+4+4*spectrum.N]u8,
    pcm:[spectrum.N][2]f32,
    levels:spectrum.Bins,
    peak:f32,
}

upload :: proc(v:^Signal,h:fe.Host,r:draw.Ring,texture:u32,dt:u32) -> fe.Error {
    data,ok:=fe.read_record(h,"/mnt/pin/monitor",&v.reader,v.buffer[:])
    release:=math.exp(-f32(dt)/48)
    v.peak*=release
    if ok {
        v.peak=max(v.peak,spectrum.unpack(data,v.pcm[:]))
        spectrum.update(&v.analysis,v.pcm[:])
    } else {
        v.pcm={}
        v.analysis.bins={}
    }
    space,_:=draw.tail(r)
    packet,rgba:=draw.texture_packet(space,texture,spectrum.BANDS,1)
    if len(packet)==0 {return .Overflow}
    for &level,i in v.levels {
        level=max(level*release,spectrum.db_height(v.analysis.bins[i]))
        sample:=v.pcm[len(v.pcm)-spectrum.BANDS+i]
        rgba[4*i]=u8(level*255)
        rgba[4*i+1]=u8(clamp(128+sample.x*2048,0,255))
        rgba[4*i+2]=u8(clamp(128+sample.y*2048,0,255))
        rgba[4*i+3]=u8(min(1,v.peak*32)*255)
    }
    return draw.submit(r,.Texture,packet)
}
