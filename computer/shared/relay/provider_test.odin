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
