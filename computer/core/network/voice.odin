// A listener sends a header alone. Speech adds 20 ms of mono PCM.
// Only the authority can add the speaker, generation and attenuation.
package network

import "core:encoding/endian"

VOICE :: 0x564f4943
SPEECH_RATE :: 16000
SPEECH_SAMPLES :: SPEECH_RATE/50
SPEECH_BYTES :: 2*SPEECH_SAMPLES
Speech :: [8+SPEECH_BYTES]byte
Audible :: [24+SPEECH_BYTES]byte
Voice_Cursor :: struct {
    generation: u64,
    sequence: u32,
}

// One sequence space per connection, including pulses and local mute
// transitions. A reconnect starts a new generation at the authority.
Voice :: struct {
    listeners: [dynamic]Voice_Cursor,
    outbound: u32,
    packet: Speech,
    samples: [SPEECH_SAMPLES]f32,
}

voice_begin :: proc(v:^Voice, count:int) -> bool {
    if count<=0 || resize(&v.listeners,count)!=nil {return false}
    for &cursor in v.listeners {cursor={}}
    v.outbound=0
    return true
}

voice_encode :: proc(v:^Voice, pcm:[]byte) -> []byte {
    if v.outbound==max(u32) {return nil}
    data:=speech_write(&v.packet,v.outbound+1,pcm)
    if len(data)>0 {v.outbound+=1}
    return data
}

is_speech :: proc(src:[]byte) -> bool {
    return len(src)==len(Audible) && endian.unchecked_get_u32le(src)==VOICE
}

voice_decode :: proc(v:^Voice,src:[]byte) -> u32 {
    return speech_receive(v.listeners[:],src,&v.samples)
}

speech_write :: proc(dst:^Speech,sequence:u32,pcm:[]byte) -> []byte {
    if sequence==0 || (len(pcm)!=0 && len(pcm)!=SPEECH_BYTES) {return nil}
    endian.unchecked_put_u32le(dst[:],VOICE)
    endian.unchecked_put_u32le(dst[4:],sequence)
    copy(dst[8:],pcm)
    return dst[:8+len(pcm)]
}

speech_sequence :: proc(src:[]byte) -> u32 {
    if len(src)!=8 && len(src)!=len(Speech) {return 0}
    if endian.unchecked_get_u32le(src)!=VOICE {return 0}
    return endian.unchecked_get_u32le(src[4:])
}

speech_relay :: proc(dst:^Audible,src:[]byte,player:u32,generation:u64,gain:f32) -> bool {
    if len(src)!=len(Speech) || speech_sequence(src)==0 || player==0 || generation==0 ||
       !(gain>0 && gain<=1) {return false}
    copy(dst[:8],src[:8])
    endian.unchecked_put_u32le(dst[8:],player)
    endian.unchecked_put_u32le(dst[12:],transmute(u32)gain)
    endian.unchecked_put_u64le(dst[16:],generation)
    copy(dst[24:],src[8:])
    return true
}

// Use the admitted roster size for storage. Never allocate on a packet's ID.
// Decode into the host's float audio buffer only after accepting the frame.
speech_receive :: proc(cursors:[]Voice_Cursor,src:[]byte,out:^[SPEECH_SAMPLES]f32) -> u32 {
    if !is_speech(src) {return 0}
    id:=endian.unchecked_get_u32le(src[8:])
    if id==0 || id>u32(len(cursors)) {return 0}
    seq:=endian.unchecked_get_u32le(src[4:])
    gen:=endian.unchecked_get_u64le(src[16:])
    gain:=transmute(f32)endian.unchecked_get_u32le(src[12:])
    prev:=&cursors[id-1]
    if gen==0 || seq==0 || !(gain>0 && gain<=1) || gen<prev.generation ||
       (gen==prev.generation && seq<=prev.sequence) {return 0}
    prev^={gen,seq}
    for &sample,i in out {
        sample=f32(i16(endian.unchecked_get_u16le(src[24+2*i:])))*(gain/32768)
    }
    return id
}
