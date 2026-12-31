package game

import "core:testing"
import m "../../shared/relay"

@(test)
independent_tracks :: proc(t:^testing.T) {
    src:=m.Profile{1920,1080,60,3}
    testing.expect_value(t,m.negotiate(0,src,{1024,768,30,1}),m.Profile{1024,576,30,1})
    testing.expect_value(t,m.negotiate(0,src,{3840,2160,120,3}),m.Profile{1920,1080,60,2})
    testing.expect_value(t,m.negotiate(0,src,{600,180,72,1}),m.Profile{320,180,60,1})
    testing.expect_value(t,m.negotiate(0,src,{}),m.Profile{})
    testing.expect_value(t,m.negotiate(0,{640,360,40,2},{800,800,90,1}),m.Profile{})
    testing.expect_value(t,m.negotiate(1,m.PCM,m.PCM),m.PCM)
    testing.expect(t,!m.valid(0,{max(u32le),max(u32le),10,1}))
    testing.expect(t,!m.fits(0,src,1920*1080*4+1))
    testing.expect(t,!m.valid(1,src))
}


@(test)
visualizer_plans :: proc(t:^testing.T) {
    film:=m.Profile{320,180,24,m.EXACT_VP8|m.VP8}
    testing.expect_value(t,m.negotiate(0,film,{336,231,60,3}),m.Profile{320,180,24,m.VP8})
    testing.expect_value(t,m.negotiate(0,film,{200,231,60,3}),m.Profile{})
    testing.expect_value(t,m.negotiate(0,film,{336,231,20,3}),m.Profile{320,180,20,m.VP8})
    src:=m.Profile{356,225,60,3|m.FILTERED_SIGNAL}
    plain:=m.Profile{336,231,60,3}
    testing.expect_value(t,m.negotiate(0,src,plain).formats,u32le(m.VP8))
    plain.formats|=m.SIGNAL
    testing.expect_value(t,m.negotiate(0,src,plain).formats,u32le(m.VP8))
    plain.formats|=m.FILTERED_SIGNAL
    plan:=m.negotiate(0,src,plain)
    testing.expect_value(t,plan.formats,u32le(m.FILTERED_SIGNAL))
    testing.expect(t,m.fits(0,plan,360) && !m.fits(0,plan,308) && !m.fits(0,plan,361))
    src.formats=3|m.SIGNAL
    testing.expect(t,m.fits(0,m.negotiate(0,src,plain),308))
    testing.expect_value(t,m.negotiate(0,src,{4,4,60,7}).formats,u32le(m.VP8))
}

@(test)
track_admission :: proc(t:^testing.T) {
    p:=m.Profile{336,212,60,2}
    testing.expect_value(t,m.limit(0,p),3)
    testing.expect_value(t,m.limit(0,{3840,2160,120,2}),1)
    key:=[]byte{0,0,0,0x9d,1,0x2a,80,1,212,0}
    testing.expect(t,vp8_allowed(p,key,false))
    testing.expect(t,!vp8_allowed(p,key[:9],true))
    key[7]=3
    testing.expect(t,!vp8_allowed(p,key,true))
    testing.expect(t,!vp8_allowed(p,[]byte{1,0,0},false))
    testing.expect(t,vp8_allowed(p,[]byte{1,0,0},true))
}
