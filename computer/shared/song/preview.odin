package playback

import "core:slice"

// On the display thread, read the selected key zone directly from a PCM16
// bank. Write min/max columns and up to twelve XM volume envelope points.
// Metadata is frame count, loop bounds, loop mode and envelope point count.
preview :: proc(d:^Document,inst,key:i32,out:[]f32,meta:[]i32)->i32 {
    if len(meta)<5 || len(out)<26 || inst<0 || inst>=i32(d.im.t[.Instruments].count) {return 0}
    width:=(len(out)-24)/2
    dst:=out
    tables:=&d.im.t
    ins:=tables[.Instruments].data[int(inst)*tables[.Instruments].stride:]
    first:=read16(ins,14)
    for i in first..<first+read16(ins,16) {
        z:=tables[.Samples].data[i*tables[.Samples].stride:]
        if key<i32(z[26]) || key>i32(z[27]) || z[24]!=0 {continue}
        start,count:=int(read32(z,0)),int(read32(z,8))
        if count==0 || ins[21]>12 {continue}
        pcm:=slice.reinterpret([]i16,d.data[start:start+2*count])
        n:=min(count,int(width))
        for j in 0..<n {
            lo,hi:=i16(32767),i16(-32768)
            for s in pcm[j*count/n:(j+1)*count/n] {lo,hi=min(lo,s),max(hi,s)}
            dst[2*j],dst[2*j+1]=f32(lo)/32768,f32(hi)/32768
        }
        meta[0],meta[1],meta[2],meta[3]=i32(count),i32(read32(z,12)),i32(read32(z,16)),i32(z[25])
        meta[4]=i32(ins[21])
        for k in 0..<int(ins[21]) {
            point:=tables[.Envelope].data[(read16(ins,22)+k)*tables[.Envelope].stride:]
            dst[2*n+2*k],dst[2*n+2*k+1]=f32(read16(point,0)),f32(read16(point,2))/65535
        }
        return i32(n)
    }
    return 0
}
