package game

import "core:testing"
import m "../../shared/relay"
import q "../../core/network/quic"
import n "../../core/network"

image_match :: proc(src,dst:m.Profile)->m.Profile {
    return m.negotiate({m.OFFER,m.IMAGE,src},{m.REQUEST,m.IMAGE,dst})
}

@(test)
endpoint_identity :: proc(t:^testing.T) {
    src := m.Header{op=m.OFFER,kind=m.AUDIO,profile=m.PCM}
    dst := m.Header{op=m.REQUEST,kind=m.IMAGE,profile=m.PCM}
    testing.expect(t,m.negotiate(m.endpoint(src),m.endpoint(dst))=={})
    src.kind=m.IMAGE
    testing.expect(t,m.negotiate(m.endpoint(src),m.endpoint(dst))==m.PCM)
    testing.expect(t,m.negotiate(m.endpoint(dst),m.endpoint(src))=={})
    src.op=m.START
    testing.expect(t,m.negotiate(m.endpoint(src),m.endpoint(dst))=={})
    testing.expect(t,image_match({320,180,24,m.PIXELS|m.OPUS},{320,180,24,m.PIXELS})=={})
    testing.expect(t,image_match({320,180,24,m.VP8},{320,180,24,m.EXACT_VP8|m.VP8})=={})
    for n in ([]int{m.BLOCK-1,m.BLOCK,m.BLOCK+1}) {
        testing.expect(t,m.fits(m.AUDIO,m.PCM,n)==(n==m.BLOCK))
    }
}

@(test)
subscription_replacement :: proc(t:^testing.T) {
    // Exercise the room parser and grant state without a transport worker.
    a: Authority
    ep: q.Endpoint
    room:=Room{authority=&a,endpoint=&ep}
    defer delete(room.clients)
    defer delete(a.world.members)
    src:=Connection{peer={player=1,generation=1},subscribed=true,media={ready=true,stream=4}}
    dst:=Connection{peer={player=2,generation=1},subscribed=true,media={ready=true,stream=4}}
    defer delete(src.media.bytes)
    defer delete(dst.media.bytes)
    room.clients[11],room.clients[12]=&src,&dst
    a.world.members[1]={generation=1}
    a.world.members[2]={generation=1}
    offer:=m.Header{op=m.OFFER,kind=m.IMAGE,profile={320,180,24,m.EXACT_VP8|m.VP8}}
    request:=m.Header{op=m.REQUEST,kind=m.IMAGE,peer=1,profile={640,480,30,m.VP8}}
    testing.expect(t,receive_media(&room,&src,{peer=11,stream=4,data=m.bytes(&offer)}))
    testing.expect(t,receive_media(&room,&dst,{peer=12,stream=4,data=m.bytes(&request)}))
    track:=&dst.media.tracks[m.IMAGE]
    testing.expect(t,track.grant!=0 && track.owner==11 && track.profile.w==320)
    track.pending=1
    before:=track^
    for size in ([]u32le{128,640}) {
        failed:=request
        failed.profile.w=size
        if size==640 {failed.profile.formats=m.PIXELS}
        testing.expect(t,receive_media(&room,&dst,{peer=12,stream=4,data=m.bytes(&failed)}))
        testing.expect(t,track^==before && dst.media.requests[m.IMAGE]==request)
    }
    request.profile.hz=20
    testing.expect(t,receive_media(&room,&dst,{peer=12,stream=4,data=m.bytes(&request)}))
    testing.expect(t,track.grant!=before.grant && track.profile.hz==20 && track.pending==0)
    ack:=m.Header{op=m.ACK,kind=m.IMAGE,grant=u32le(before.grant)}
    testing.expect(t,receive_media(&room,&dst,{peer=12,stream=4,data=m.bytes(&ack)}))
    // The retired grant must be discarded before validating its VP8 payload.
    late:=m.Header{op=m.DATA,kind=m.IMAGE,grant=ack.grant,profile={w=1}}
    packet:[m.SIZE+1]byte
    copy(packet[:],m.bytes(&late))
    testing.expect(t,receive_media(&room,&src,{peer=11,stream=4,data=packet[:]}))
    testing.expect(t,track.pending==0 && !track.key)
    offer.profile={}
    testing.expect(t,receive_media(&room,&src,{peer=11,stream=4,data=m.bytes(&offer)}))
    testing.expect(t,track^=={} && dst.media.requests[m.IMAGE]=={})
    a.world.members[1]={generation=2}
    testing.expect(t,!receive_media(&room,&src,{peer=11,stream=4,data=packet[:]}))
}

@(test)
independent_tracks :: proc(t:^testing.T) {
    src:=m.Profile{1920,1080,60,3}
    testing.expect_value(t,image_match(src,{1024,768,30,1}),m.Profile{1024,576,30,1})
    testing.expect_value(t,image_match(src,{3840,2160,120,3}),m.Profile{1920,1080,60,2})
    testing.expect_value(t,image_match(src,{600,180,72,1}),m.Profile{320,180,60,1})
    testing.expect_value(t,image_match(src,{}),m.Profile{})
    testing.expect_value(t,image_match({640,360,40,2},{800,800,90,1}),m.Profile{})
    testing.expect_value(t,m.negotiate({m.OFFER,m.AUDIO,m.PCM},{m.REQUEST,m.AUDIO,m.PCM}),m.PCM)
    testing.expect(t,!m.valid(0,{max(u32le),max(u32le),10,1}))
    testing.expect(t,!m.fits(0,src,1920*1080*4+1))
    testing.expect(t,!m.valid(1,src))
}


@(test)
visualizer_plans :: proc(t:^testing.T) {
    film:=m.Profile{320,180,24,m.EXACT_VP8|m.VP8}
    testing.expect_value(t,image_match(film,{336,231,60,3}),m.Profile{320,180,24,m.VP8})
    testing.expect_value(t,image_match(film,{200,231,60,3}),m.Profile{})
    testing.expect_value(t,image_match(film,{336,231,20,3}),m.Profile{320,180,20,m.VP8})
    src:=m.Profile{356,225,60,3|m.FILTERED_SIGNAL}
    plain:=m.Profile{336,231,60,3}
    testing.expect_value(t,image_match(src,plain).formats,u32le(m.VP8))
    plain.formats|=m.SIGNAL
    testing.expect_value(t,image_match(src,plain).formats,u32le(m.VP8))
    plain.formats|=m.FILTERED_SIGNAL
    plan:=image_match(src,plain)
    testing.expect_value(t,plan.formats,u32le(m.FILTERED_SIGNAL))
    testing.expect(t,m.fits(0,plan,360) && !m.fits(0,plan,308) && !m.fits(0,plan,361))
    src.formats=3|m.SIGNAL
    testing.expect(t,m.fits(0,image_match(src,plain),308))
    testing.expect_value(t,image_match(src,{4,4,60,7}).formats,u32le(m.VP8))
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

@(test)
replay_grants :: proc(t:^testing.T) {
    offer:=m.Endpoint{m.OFFER,m.REPLAY,m.RECORDS}
    want:=m.Endpoint{m.REQUEST,m.REPLAY,m.RECORDS}
    want.profile.h=7
    testing.expect(t,m.negotiate(offer,want)==want.profile)
    testing.expect(t,m.limit(m.REPLAY,want.profile)==m.PAGES_IN_FLIGHT)
    testing.expect(t,m.fits(m.REPLAY,want.profile,m.PAGE+1))
    testing.expect(t,!m.fits(m.REPLAY,want.profile,m.PAGE+2))
    testing.expect(t,!m.fits(m.IMAGE,want.profile,m.PAGE))
    testing.expect(t,!m.valid(m.AUDIO,want.profile))
    want.kind=m.IMAGE
    testing.expect(t,m.negotiate(offer,want)=={})
    want.kind=m.REPLAY
    want.profile.hz+=1
    testing.expect(t,m.negotiate(offer,want)=={})
}

@(test)
replay_revoke_and_resume :: proc(t:^testing.T) {
    a:Authority
    ep:q.Endpoint
    room:=Room{authority=&a,endpoint=&ep}
    defer delete(room.clients)
    defer delete(a.world.members)
    src:=Connection{peer={player=1,generation=1},subscribed=true,media={ready=true,stream=4}}
    dst:=Connection{peer={player=2,generation=1},subscribed=true,media={ready=true,stream=4}}
    defer delete(src.media.bytes)
    defer delete(dst.media.bytes)
    room.clients[11],room.clients[12]=&src,&dst
    a.world.members[1]={generation=1}
    a.world.members[2]={generation=1}
    offer:=m.Header{op=m.OFFER,kind=m.REPLAY,profile=m.RECORDS}
    want:=m.Header{op=m.REQUEST,kind=m.REPLAY,peer=1,profile=m.RECORDS}
    track:=&dst.media.tracks[m.REPLAY]
    testing.expect(t,receive_media(&room,&src,{peer=11,stream=4,data=m.bytes(&offer)}))
    testing.expect(t,track.grant==0)
    testing.expect(t,receive_media(&room,&dst,{peer=12,stream=4,data=m.bytes(&want)}))
    old:=track.grant
    testing.expect(t,old!=0 && track.owner==11)
    testing.expect(t,dst.media.tracks[m.IMAGE].grant==0 && dst.media.tracks[m.AUDIO].grant==0)
    want.profile.h=7
    testing.expect(t,receive_media(&room,&dst,{peer=12,stream=4,data=m.bytes(&want)}))
    testing.expect(t,track.grant!=old && track.profile.h==7)
    stale:=m.Header{op=m.ACK,kind=m.REPLAY,grant=u32le(old)}
    testing.expect(t,receive_media(&room,&dst,{peer=12,stream=4,data=m.bytes(&stale)}))
    offer.profile={}
    testing.expect(t,receive_media(&room,&src,{peer=11,stream=4,data=m.bytes(&offer)}))
    testing.expect(t,track^=={} && dst.media.requests[m.REPLAY]=={})
}

@(test)
audio_stream_binding :: proc(t:^testing.T) {
    link:=Media_Link{stream=4}
    part:=q.Event{kind=.Stream,stream=8,data=transmute([]byte)string("CJR")}
    testing.expect(t,!attach_audio(&link,part))
    link.ready=true
    testing.expect(t,attach_audio(&link,part))
    testing.expect(t,!audio_lane(&link,{op=m.DATA,kind=m.AUDIO}))
    part.data=transmute([]byte)string("A2")
    part.stream=12
    testing.expect(t,!attach_audio(&link,part))
    part.stream=8
    testing.expect(t,attach_audio(&link,part))
    testing.expect(t,!attach_audio(&link,part))
    for op in ([]u32le{m.DATA,m.MOUNT,m.IDENTIFY,m.CLOCK}) {
        testing.expect(t,audio_lane(&link,{op=op,kind=m.AUDIO}))
        testing.expect(t,!audio_lane(&link,{op=op,kind=m.IMAGE}))
        testing.expect(t,!audio_lane(&link,{op=op,kind=m.REPLAY}))
    }
    testing.expect(t,!audio_lane(&link,{op=m.ACK,kind=m.AUDIO}))
    link=Media_Link{stream=4,ready=true}
    part.data=transmute([]byte)string("CJRA2x")
    testing.expect(t,!attach_audio(&link,part))
    part.data=transmute([]byte)string("CJRA2")
    link.tracks[m.AUDIO].grant=3
    testing.expect(t,!attach_audio(&link,part))
    link.tracks[m.AUDIO]={}
    link.requests[m.AUDIO].peer=1
    testing.expect(t,!attach_audio(&link,part))
}

@(test)
media_only_lease :: proc(t:^testing.T) {
    a:Authority
    defer delete(a.world.members)
    a.world.members[1]={generation=4}
    peer:=n.Peer{player=1,generation=4}
    req:=n.Message{kind=.Read,action=n.STATE_TAG,player=1}
    for mode in ([]u32{0,n.MEDIA_ONLY}) {
        req.argument=mode
        packet:=generation_lease(&a,&peer,req)
        reply,ok:=n.decode(packet[:])
        testing.expect(t,ok==.OK && reply.status==.OK && reply.sequence==4 && reply.subject==mode)
    }
    peer.generation=3
    packet:=generation_lease(&a,&peer,req)
    denied,_:=n.decode(packet[:])
    testing.expect(t,denied.status==.Denied)
}

@(test)
replacement_viewer_retires_stalled_media :: proc(t:^testing.T) {
    a:Authority
    ep:q.Endpoint
    room:=Room{authority=&a,endpoint=&ep}
    defer delete(room.clients)
    defer delete(a.world.members)
    a.world.members[1]={generation=1}
    a.world.members[2]={generation=2}
    src:=Connection{peer={player=1,generation=1},subscribed=true,media={ready=true,stream=4}}
    src.media.offers[m.REPLAY]={m.OFFER,m.REPLAY,m.RECORDS}
    old:=Connection{peer={player=2,generation=1},subscribed=true,media={ready=true,stream=4}}
    old.media.tracks[m.REPLAY]={grant=9,owner=11,profile=m.RECORDS,pending=3}
    fresh:=Connection{peer={player=2,generation=2},subscribed=true}
    room.clients[11],room.clients[12],room.clients[13]=&src,&old,&fresh
    room.next_track=9
    defer delete(fresh.media.bytes)
    hello:=transmute([]byte)string("CJRM2")
    testing.expect(t,receive_media(&room,&fresh,{peer=13,stream=4,data=hello}))
    testing.expect(t,!old.media.ready && old.media.tracks[m.REPLAY]=={})
    testing.expect(t,!receive_media(&room,&old,{peer=12,stream=4,data=hello}))
    want:=m.Header{op=m.REQUEST,kind=m.REPLAY,peer=1,profile=m.RECORDS}
    want.profile.h=18
    testing.expect(t,receive_media(&room,&fresh,{peer=13,stream=4,data=m.bytes(&want)}))
    sub:=fresh.media.tracks[m.REPLAY]
    testing.expect(t,sub.grant==10 && sub.pending==0 && sub.profile.h==18)
}
