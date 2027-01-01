#+build !freestanding
package relay

import "core:testing"
import le "core:encoding/endian"

@(test)
timed_movie :: proc(t:^testing.T) {
    // VFR, including the 33.367 ms fractional timestamp and a long pause.
    data:[MOVIE_HEADER+52*(3+11)]byte
    copy(data[:],"CJM2")
    for n,i in ([5]u32{64,32,3,10,200}) {le.unchecked_put_u32le(data[4+i*4:],n)}
    size:=u64(len(data))
    timestamps:=[3]u64{0,33367,142000}
    for i in 0..<14 {
        b:=data[MOVIE_HEADER+i*ENTRY:]
        ts:=u64(max(0,i-4)*20000)
        if i<3 {ts=timestamps[i]}
        le.unchecked_put_u64le(b,ts)
        le.unchecked_put_u64le(b[8:],size)
        le.unchecked_put_u32le(b[16:],20)
        size+=20
    }
    m,ok:=movie_open(data[:],size)
    testing.expect(t,ok && m.image.hz==30)
    _,bad:=movie_open(data[:],size-1)
    testing.expect(t,!bad)
    testing.expect(t,seek(&m,0,100))
    v,a,p:Cursor
    expected:=[4]u32{0,33,0,142}
    for c,i in ([4]u64{140,174,261,282}) {
        frame,ready:=next_unit(&m,&v,0,c,m.clock)
        testing.expect(t,ready==(i!=2))
        if ready {testing.expect(t,frame.ms==expected[i])}
    }
    testing.expect(t,seek(&m,120,500))
    for i in 0..<5 {
        sound,s:=next_unit(&m,&a,1,500,m.clock)
        testing.expect(t,s && sound.discard==(i<4) && sound.ms==40+u32(i)*20)
    }
    tick,first:=pulse(&m,&p,500)
    _,again:=pulse(&m,&p,510)
    testing.expect(t,first && !again)
    f:Follower
    follow(&f,tick,1024)
    testing.expect(t,position(f.clock,1034)==130)
    testing.expect(t,seek(&m,4,512))
    back,jump:=pulse(&m,&p,512)
    follow(&f,back,1036)
    testing.expect(t,jump && position(f.clock,1036)==4)
    testing.expect(t,!seek(&m,200,580))
    data[len(data)-1]=1
    testing.expect(t,digest(data[:])!=m.id)
}

@(test)
codec_selection :: proc(t:^testing.T) {
    both := Endpoint{OFFER,AUDIO,AUDIO_ANY}
    testing.expect(t,negotiate(both,{REQUEST,AUDIO,AUDIO_ANY})==OPUS_STEREO)
    testing.expect(t,!movie_source(1,AUDIO_ANY))
    testing.expect(t,negotiate(both,{REQUEST,AUDIO,PCM})==PCM)
    testing.expect(t,negotiate({OFFER,AUDIO,OPUS_STEREO},{REQUEST,AUDIO,AUDIO_ANY})==OPUS_STEREO)
    testing.expect(t,negotiate({OFFER,AUDIO,OPUS_STEREO},{REQUEST,AUDIO,PCM})=={})
    testing.expect(t,negotiate({OFFER,AUDIO,PCM},{REQUEST,AUDIO,AUDIO_ANY})==PCM)
    testing.expect(t,!fits(1,OPUS_STEREO,MAX_OPUS+1))
    testing.expect(t,image_formats(true,false,false,SIGNAL)==PIXELS|VP8)
    testing.expect(t,image_formats(true,true,false,FILTERED_SIGNAL)==PIXELS|VP8|FILTERED_SIGNAL)
}
