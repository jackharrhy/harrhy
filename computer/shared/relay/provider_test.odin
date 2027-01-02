#+build !freestanding
package relay

import "core:testing"

@(test)
provider_records :: proc(t:^testing.T) {
    h:=Provider_Header{{'C','J','P','1'},IMAGE,2,2,30,16}
    testing.expect(t,provider_valid(h,{}))
    testing.expect(t,!provider_valid(h,{1,2,30,PIXELS}))
    h.bytes=17
    testing.expect(t,!provider_valid(h,{}))
    h.w=max(u32le)
    h.h=max(u32le)
    testing.expect(t,!provider_valid(h,{}))
    h={h.magic,AUDIO,48000,2,50,BLOCK}
    testing.expect(t,provider_valid(h,{}))
    h.bytes-=1
    testing.expect(t,!provider_valid(h,{}))
    src:=[16]byte{12=1,13=2,14=3,15=4}
    dst:[4]byte
    testing.expect(t,fit_rgba(dst[:],src[:],{1,1,30,PIXELS},{2,2,30,PIXELS}))
    testing.expect(t,dst==[4]byte{1,2,3,4})
}

@(test)
provider_buffering_is_opt_in :: proc(t:^testing.T) {
    source:=Endpoint{OFFER,AUDIO,PROVIDER_AUDIO}
    timed:=Endpoint{REQUEST,AUDIO,TIMED_OPUS}
    testing.expect(t,negotiate(source,timed)==TIMED_OPUS)
    testing.expect(t,audio_grant(negotiate(source,timed),allow_timed=true))
    testing.expect(t,!audio_grant(TIMED_OPUS))
    testing.expect(t,!audio_grant(PROVIDER_AUDIO,allow_timed=true))
    testing.expect(t,negotiate(source,{REQUEST,AUDIO,live_audio(true)})==OPUS_STEREO)
    testing.expect(t,negotiate({OFFER,AUDIO,PCM},{REQUEST,AUDIO,live_audio(false)})==PCM)
    testing.expect(t,negotiate(source,{REQUEST,AUDIO,AUDIO_ANY})==OPUS_STEREO)
    testing.expect(t,negotiate(source,{REQUEST,AUDIO,PCM})==PCM)
    testing.expect(t,negotiate({OFFER,AUDIO,OPUS_STEREO},timed)=={})
    testing.expect(t,negotiate({OFFER,AUDIO,AUDIO_ANY},timed)=={})
    testing.expect(t,limit(AUDIO,OPUS_STEREO)==8 && limit(AUDIO,TIMED_OPUS)==50)
    testing.expect(t,fits(AUDIO,TIMED_OPUS,MAX_OPUS) && !fits(AUDIO,TIMED_OPUS,MAX_OPUS+1))
}
