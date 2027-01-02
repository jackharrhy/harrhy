package game

import "core:fmt"
import q "../../core/network/quic"
import m "../../shared/relay"

Media_Link :: struct {
    stream,audio_stream:u64,
    audio_prefix:int,
    ready:bool,
    bytes:[dynamic]byte,
    offers:[m.TRACKS]m.Endpoint,
    requests:[m.TRACKS]m.Header,
    tracks:[m.TRACKS]Subscription,
}

Subscription :: struct {
    owner:u64,
    grant:u32,
    profile:m.Profile,
    source:m.Profile,
    pending:int,
    key:bool,
    identified,local:bool,
}

media_member :: proc(r:^Room,c:^Connection) -> bool {
    return c!=nil && c.subscribed && r.authority.hosted.id=="" && !c.peer.hosted &&
           c.peer.player!=0 && c.peer.generation!=0 &&
           r.authority.world.members[c.peer.player].generation==c.peer.generation
}

// Only the receiver's audio lifecycle moves. Its mount, packets and
// revocation stay in order even when the image stream loses a packet.
audio_lane :: proc(link:^Media_Link,h:m.Header)->bool {
    return link.audio_prefix==len("CJRA2") && h.kind==m.AUDIO &&
           (h.op==m.MOUNT || h.op==m.DATA || h.op==m.IDENTIFY || h.op==m.CLOCK)
}

media_send :: proc(r:^Room,id:u64,data:[]byte) -> bool {
    c:=r.clients[id]
    if !media_member(r,c) || !c.media.ready || len(data)<m.SIZE {return false}
    stream:=c.media.audio_stream if audio_lane(&c.media,m.read(data)) else c.media.stream
    return q.send(r.endpoint,{kind=.Stream,peer=id,stream=stream,data=data})
}

// A second WebTransport stream may be attached only before subscribing.
// It cannot create grants, carry requests or move an active subscription.
attach_audio :: proc(link:^Media_Link,e:q.Event)->bool {
    prefix := "CJRA2"
    if !link.ready || e.kind!=.Stream || e.stream==0 ||
       link.requests[m.AUDIO]!={} || link.tracks[m.AUDIO].grant!=0 ||
       link.audio_prefix==len(prefix) || len(e.data)>len(prefix)-link.audio_prefix {return false}
    if link.audio_stream!=0 && e.stream!=link.audio_stream {return false}
    end:=link.audio_prefix+len(e.data)
    if string(e.data)!=prefix[link.audio_prefix:end] {return false}
    link.audio_stream=e.stream
    link.audio_prefix=end
    return true
}

signal_media :: proc(r:^Room,id:u64,header:m.Header) {
    h:=header
    if !media_send(r,id,m.bytes(&h)) {q.send(r.endpoint,{kind=.Closed,peer=id})}
}

// The input owns its subscription. Two viewers of one output can request
// different profiles without resizing each other's desktops.
reconcile :: proc(r:^Room,id:u64,k:int,replacement:^m.Header=nil) {
    c:=r.clients[id]
    sub:=&c.media.tracks[k]
    req:=c.media.requests[k]
    if replacement!=nil {req=replacement^}
    owner:u64
    profile,source:m.Profile
    if c.media.ready && req.peer!=0 && req.profile!={} {
        for peer,src in r.clients {
            if src.peer.player!=u32(req.peer) || !src.media.ready || !media_member(r,src) {continue}
            offer:=src.media.offers[k]
            if peer==id && !m.movie_source(k,offer.profile) {continue}
            profile=m.negotiate(offer,m.endpoint(req))
            if profile!={} {owner=peer;source=offer.profile}
            break
        }
        // An unsuccessful request cannot disturb a live grant. A publisher
        // withdrawing its offer must still retire every dependent grant.
        if replacement!=nil && owner==0 && sub.grant!=0 {return}
    }
    same:=sub.owner==owner && sub.profile==profile && sub.source==source
    if !same && owner!=0 && r.next_track==max(u32) {
        if replacement!=nil {return}
        owner=0
    }
    c.media.requests[k]=req
    if same {return}
    if sub.grant!=0 {
        if old:=r.clients[sub.owner];old!=nil && old.media.ready {
            signal_media(r,sub.owner,{op=m.START,kind=u32le(k),peer=u32le(c.peer.player),grant=u32le(sub.grant)})
        }
        if c.media.ready {signal_media(r,id,{op=m.MOUNT,kind=u32le(k),grant=u32le(sub.grant)})}
        sub^={}
    }
    if owner==0 {return}
    r.next_track+=1
    sub^={owner=owner,grant=r.next_track,profile=profile,source=source}
    signal_media(r,id,{m.MOUNT,u32le(k),req.peer,u32le(sub.grant),profile})
    signal_media(r,owner,{m.START,u32le(k),u32le(c.peer.player),u32le(sub.grant),profile})
    fmt.println("Stitch track",sub.grant,"from",u32(req.peer),"to",c.peer.player,"kind",k,"profile",profile)
}

advertise :: proc(r:^Room,c:^Connection,k:int) {
    for id,dst in r.clients {
        if !dst.media.ready {continue}
        // No unsolicited replay messages to existing two-track clients.
        if k==m.REPLAY && dst.media.requests[k].peer!=u32le(c.peer.player) {continue}
        if dst==c && c.media.offers[k]!={} && !m.movie_source(k,c.media.offers[k].profile) {
            signal_media(r,id,{op=m.OFFER,kind=u32le(k),peer=u32le(c.peer.player)})
            reconcile(r,id,k)
            continue
        }
        signal_media(r,id,{m.OFFER,u32le(k),u32le(c.peer.player),0,c.media.offers[k].profile})
        if u32(dst.media.requests[k].peer)==c.peer.player {
            if c.media.offers[k]=={} {dst.media.requests[k]={}}
            reconcile(r,id,k)
        }
    }
}

release_media :: proc(r:^Room,id:u64,c:^Connection) {
    if c.media.stream==0 {return}
    c.media.ready=false
    for k in 0..<m.TRACKS {
        if r.clients[id]==c {reconcile(r,id,k)}
        if c.media.offers[k]!={} {c.media.offers[k]={};advertise(r,c,k)}
    }
    delete(c.media.bytes)
    c.media={}
}

receive_media :: proc(r:^Room,c:^Connection,e:q.Event)->bool {
    if !media_member(r,c) {return false}
    link:=&c.media
    if link.stream==0 {link.stream=e.stream}
    if link.stream!=e.stream {
        if !attach_audio(link,e) {return false}
        if link.audio_prefix<len("CJRA2") {return true}
        hello:=m.Header{op=m.HELLO,kind=m.AUDIO,peer=u32le(c.peer.player)}
        // Datagram priority 2, journal 4, audio 6, bulk resources 8/9.
        return q.send(r.endpoint,{kind=.Stream,peer=e.peer,stream=e.stream,priority=6,data=m.bytes(&hello)})
    }
    if e.kind==.Fin {release_media(r,e.peer,c);return true}
    append(&link.bytes,..e.data)
    data:=link.bytes[:]
    defer {
        copy(link.bytes[:],data)
        resize(&link.bytes,len(data))
    }
    if !link.ready {
        if len(data)<5 {return true}
        if string(data[:5])!="CJRM2" {return false}
        data=data[5:]
        // A reconnect may finish before the old path times out. Send the
        // former grant's revocation before the new viewer can request one.
        for id,prior in r.clients {
            if prior!=c && prior.peer.player==c.peer.player &&
               prior.peer.generation<c.peer.generation && prior.media.ready {
                release_media(r,id,prior)
            }
        }
        link.ready=true
        signal_media(r,e.peer,{op=m.HELLO,peer=u32le(c.peer.player),profile={formats=1}})
        for _,src in r.clients {
            if src==c || !src.media.ready || !media_member(r,src) {continue}
            for p in src.media.offers {
                if p!={} && p.kind!=m.REPLAY {signal_media(r,e.peer,{m.OFFER,p.kind,u32le(src.peer.player),0,p.profile})}
            }
        }
    }
    for len(data)>=m.SIZE {
        h:=m.read(data)
        k:=int(h.kind)
        if k>=m.TRACKS {return false}
        n:=0
        switch h.op {
        case m.OFFER:
            if h.peer!=0 || h.grant!=0 || (k==m.REPLAY && h.profile.h!=0) {return false}
            if m.valid(u32(k),h.profile) && link.offers[k].profile!=h.profile {
                link.offers[k]=m.endpoint(h) if h.profile!={} else m.Endpoint{}
                advertise(r,c,k)
            }
        case m.REQUEST:
            if h.grant!=0 {return false}
            if m.valid(u32(k),h.profile) {reconcile(r,e.peer,k,&h)}
        case m.IDENTIFY,m.CLOCK:
            if h.op==m.IDENTIFY {n=size_of(m.Digest)}
            if len(data)<m.SIZE+n {return true}
            for id,dst in r.clients {
                sub:=&dst.media.tracks[k]
                if sub.owner!=e.peer || sub.grant!=u32(h.grant) || !dst.media.ready {continue}
                if !m.movie_source(k,sub.source) {return false}
                if h.op==m.IDENTIFY {
                    if sub.identified {return false}
                    sub.identified=true
                } else {
                    if !sub.local || h.profile.formats==0 {break}
                }
                media_send(r,id,data[:m.SIZE+n])
                break
            }
        case m.HAVE:
            sub:=&link.tracks[k]
            if sub.grant!=0 && sub.grant==u32(h.grant) && sub.identified {
                sub.local=h.profile.w==1
                signal_media(r,sub.owner,{op=m.HAVE,kind=h.kind,grant=h.grant,profile={w=u32le(sub.local)}})
            }
        case m.DATA:
            n=int(h.profile.w)
            if n==0 || n>m.MAX_BYTES {return false}
            if len(data)<m.SIZE+n {return true}
            for id,dst in r.clients {
                sub:=&dst.media.tracks[k]
                if sub.owner!=e.peer || sub.grant!=u32(h.grant) || !dst.media.ready {continue}
                if !m.fits(u32(k),sub.profile,n) || sub.pending>=m.limit(u32(k),sub.profile) {return false}
                if sub.profile.formats==m.VP8 {
                    if !vp8_allowed(sub.profile,data[m.SIZE:m.SIZE+n],sub.key) {return false}
                    sub.key=true
                }
                if media_send(r,id,data[:m.SIZE+n]) {sub.pending+=1}
                break
            }
        case m.ACK:
            sub:=&link.tracks[k]
            if sub.grant!=0 && sub.grant==u32(h.grant) {
                if sub.pending==0 {return false}
                sub.pending-=1
                signal_media(r,sub.owner,{op=m.ACK,kind=h.kind,grant=h.grant})
            }
        case:return false
        }
        data=data[m.SIZE+n:]
    }
    return true
}


// VP8 can resize on a keyframe. Reject oversized pictures before forwarding
// to the browser, where allocation happens before the decoder output callback.
vp8_allowed :: proc(p:m.Profile,frame:[]byte,started:bool)->bool {
    if len(frame)<3 {return false}
    if frame[0]&1!=0 {return started}
    if len(frame)<10 || frame[3]!=0x9d || frame[4]!=1 || frame[5]!=0x2a {return false}
    w:=u32(frame[6]) | (u32(frame[7])&63)<<8
    h:=u32(frame[8]) | (u32(frame[9])&63)<<8
    return w==u32(p.w) && h==u32(p.h)
}
