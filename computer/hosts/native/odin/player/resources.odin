package player

import "base:intrinsics"
import "core:compress/deflate"
import le "core:encoding/endian"
import "core:fmt"
import "core:os"
import "core:time"
import "core:strconv"
import relay "../../../../shared/relay"
import "../../../../server/game"
import "../../../../shared/chip"
import q "../../../../core/network/quic"
import session "../../../../shared/session"
import p "../presenter"
import dev "../device"
import audio "../audio"

HAS_VPX :: #config(COMPUTER_VPX,false)
when HAS_VPX {
    foreign import bridge "footbag.o"
    foreign bridge {
        cj_track :: proc "c"(w,h,hz,writing:i32)->rawptr ---
        cj_end_track :: proc "c"(track:rawptr) ---
        cj_encode :: proc "c"(track:rawptr,src,dst:[^]byte,n:i32)->i32 ---
        cj_decode :: proc "c"(track:rawptr,src:[^]byte,n:i32,dst:[^]byte)->i32 ---
    }
}
close_track :: proc(track:rawptr) {
    when HAS_VPX {if track!=nil {cj_end_track(track)}}
}
open_track :: proc(p:relay.Profile,writing:bool)->rawptr {
    when HAS_VPX {
        if p.formats==relay.VP8 {return cj_track(i32(p.w),i32(p.h),i32(p.hz),i32(writing))}
    }
    return nil
}

Broadcast :: struct {
    provider:Provider,
    decoder,opus:rawptr,
    local:[2]bool,
    followers:[2]relay.Follower,
    formats:u32le,
    opened,ready,patched:bool,
    offers:[2]relay.Profile,
    demands,incoming:[2]relay.Header,
    outputs:map[u32]Delivery,
    catalog:map[u32]u32,
    pixels:[dynamic]byte,
    size:[2]u32,
    source:string,
    file:^os.File,
    origin:time.Tick,
    test_movie:bool,
    connected_at:u64,
    epochs:[2]u32le,
    seq:u64,
    sent,received,dropped:[2]int,
    peak,rx_peak:f32,
    ticket:^dev.Download,
    gpu:^dev.Device,
    key:[2]u32,
    grant:u32,
    rate:u32le,
}

Delivery :: struct {
    audio_packet:relay.Audio_Packet,
    header:relay.Header,
    encoder,audio_encoder:rawptr,
    cursor:relay.Cursor,
    movie,waiting,local:bool,
    pending:int,
    audio_grant:u32,
    sent,expired,skipped:int,
    delayed:[dynamic][relay.BLOCK]byte,
    due:time.Tick,
}

resource_send :: proc(s:^q.Client,data:[]byte) -> bool {
    return q.send(&s.endpoint,{peer=s.peer,kind=.Stream,stream=max(u64),data=data})
}

relay_control :: proc(s:^q.Client,h:relay.Header) {
    packet:=h
    if !resource_send(s,relay.bytes(&packet)) {s.failed=true}
}

consume_resources :: proc(d:^Desktop,s:^q.Client) {
    b:=&d.broadcast
    data:=s.resource_bytes[:]
    defer {
        copy(s.resource_bytes[:],data)
        resize(&s.resource_bytes,len(data))
    }
    for len(data)>=relay.SIZE {
        h:=relay.read(data)
        k,peer,g:=int(h.kind),u32(h.peer),u32(h.grant)
        if k>1 {s.failed=true;return}
        if k==relay.AUDIO && (h.op==relay.START || h.op==relay.MOUNT) && h.profile!={} {
            timed:=h.op==relay.START && b.offers[k]==relay.PROVIDER_AUDIO
            if !relay.audio_grant(h.profile,allow_timed=timed) {s.failed=true;return}
        }
        n:=0
        switch h.op {
        case relay.HELLO:
            b.ready=session.attach_media(&d.graph,"room","room")
            session.choose_media(&d.graph,{preference("COMPUTER_STITCH_IMAGE"),preference("COMPUTER_STITCH_AUDIO")})
            d.topology=true
        case relay.OFFER:
            bits:=b.catalog[peer] &~ (u32(1)<<uint(k))
            if h.profile!={} {bits|=1<<uint(k)}
            b.catalog[peer]=bits
            session.peer_offer(&d.graph,peer,bits)
            d.topology=true
        case relay.START:
            if old,ok:=b.outputs[g];ok {close_delivery(old);delete_key(&b.outputs,g)}
            if h.profile!={} {
                movie:=session.movie_track(&d.graph,k)
                encoder:=open_track(h.profile,true) if !movie else rawptr(nil)
                if !movie && h.profile.formats==relay.VP8 && encoder==nil {b.formats=relay.PIXELS}
                b.outputs[g]={header=h,encoder=encoder,movie=movie,waiting=movie}
                // Pair the two streams once per mount. Revocation removes the
                // grant from outputs, so a stale pairing cannot stall video.
                if !movie {
                    for id,&other in b.outputs {
                        if other.movie || other.header.peer!=h.peer || other.header.kind==h.kind {continue}
                        if k==1 {other.audio_grant=g} else {image:=&b.outputs[g];image.audio_grant=id}
                    }
                }
                if movie {
                    id:=relay.Header{op=relay.IDENTIFY,kind=h.kind,grant=h.grant}
                    packet:[relay.SIZE+32]byte
                    copy(packet[:],relay.bytes(&id))
                    copy(packet[relay.SIZE:],d.graph.media.film.id[:])
                    if !resource_send(s,packet[:]) {s.failed=true;return}
                }
            }
        case relay.IDENTIFY:
            n=32
            if len(data)<relay.SIZE+n {return}
            if b.incoming[k].grant==h.grant {
                id:relay.Digest
                copy(id[:],data[relay.SIZE:][:n])
                b.local[k]=b.file!=nil && d.graph.media.film.id==id
                relay_control(s,{op=relay.HAVE,kind=h.kind,grant=h.grant,profile={w=u32le(b.local[k])}})
            }
        case relay.HAVE:
            if dst,ok:=&b.outputs[g];ok && dst.movie {
                dst.waiting,dst.local,dst.cursor=false,h.profile.w==1,{}
                fmt.println("Movie subscription",g,"local",dst.local)
            }
        case relay.CLOCK:
            if b.incoming[k].grant==h.grant && b.local[k] {
                relay.follow(&b.followers[k],h.profile,u64(time.tick_since(b.origin)/time.Millisecond))
            }
        case relay.MOUNT:
            b.local[k],b.followers[k]=false,{}
            if k==0 {
                clear(&b.pixels)
                close_track(b.decoder)
                b.decoder=open_track(h.profile,false)
            }
            b.epochs[k]=0
            if k==1 {close_opus(b);audio.room_flush(&d.rack.sound.mixer.reception)}
            b.incoming[k]=h
        case relay.ACK:
            if dst,ok:=&b.outputs[g];ok && dst.pending>0 {
                dst.pending-=1
                if k==1 && len(dst.delayed)>0 {
                    if b.offers[1]!={} && !session.movie_track(&d.graph,1) {post_pcm(s,b,dst,dst.delayed[0][:4*relay.audio_frames(dst.header.profile)])}
                    ordered_remove(&dst.delayed,0)
                }
            }
        case relay.DATA:
            n=int(h.profile.w)
            p:=b.incoming[k].profile
            if h.grant!=b.incoming[k].grant || !relay.fits(u32(k),p,n) {s.failed=true;return}
            if len(data)<relay.SIZE+n {return}
            payload:=data[relay.SIZE:relay.SIZE+n]
            if b.demands[k].peer==b.incoming[k].peer {
                if !consume_unit(d,k,p,payload,h.profile) {s.failed=true;return}
            }
            relay_control(s,{op=relay.ACK,kind=h.kind,grant=h.grant})
        case:s.failed=true;return
        }
        data=data[relay.SIZE+n:]
    }
}

preference :: proc(name:string)->u32 {
    v,_:=strconv.parse_uint(os.get_env(name,context.temp_allocator))
    return u32(v)
}

image_profile :: proc(size:[2]u32,rate,formats:u32le)->relay.Profile {
    p:=relay.Profile{u32le(size.x),u32le(size.y),rate,formats}
    return p if relay.valid(0,p) else relay.Profile{}
}

// Sharing is opted into locally, never by loading a project from another user.
local_patch :: proc(d:^Desktop,cmd:string)->bool {
    packet:=make([]byte,8+len(cmd),context.temp_allocator)
    le.unchecked_put_u64le(packet,d.graph.revision)
    copy(packet[8:],cmd)
    session.graph_request(&d.graph,d.slots[:],packet,true)
    return string(d.graph.reply[:])=="Ok"
}

pump_resources :: proc(d:^Desktop,app:^Player) {
    c:=cast(^game.Client)app.link
    if c!=nil && d.rack.sound!=nil && d.bus==&d.rack {
        chip.align(&d.rack.sound.mixer.chip,c.music_clock.origin_us)
    }
    if c==nil || c.hosted || d.bus!=&d.rack {return}
    s:=&c.socket
    b:=&d.broadcast
    if !b.opened {
        if !resource_send(s,transmute([]byte)string("CJRM2")) {return}
        b.opened=true
        b.formats=relay.image_formats(HAS_VPX,false,false,0)
        b.rate=u32le(preference("COMPUTER_STITCH_FPS"))
        if b.rate==0 {b.rate=u32le(max(1,300/max(1,app.guest.dt)))}
        b.source=os.get_env("COMPUTER_STITCH_SHARE",context.allocator)
    }
    consume_resources(d,s)
    if b.ready && app.provider==.Waiting {
        open_provider(d)
        app.provider=.Streaming if b.provider.active else .Failed
    }
    if b.ready && b.file==nil && !b.patched {
        path:=os.get_env("COMPUTER_STITCH_LOCAL",context.temp_allocator)
        if path!="" {
            b.patched=true
            if !mount_film(d,path) {fmt.println("Cannot open cached movie")}
        }
    }
    if !b.ready {return}
    if !b.patched && b.file==nil {
        path:=os.get_env("COMPUTER_STITCH_MOVIE",context.temp_allocator)
        if path!="" {
            b.patched=true
            b.test_movie=preference("COMPUTER_TEST_MOVIE")==1
            if !mount_film(d,path) || !local_patch(d,"connect /dev/movie /net/to/room/image") ||
               !local_patch(d,"connect /dev/movie-audio /net/to/room/audio") {
                fmt.println("Failed to mount Stitch movie")
                session.mount_movie(&d.graph,false)
                close_film(b)
            }
        }
    }
    if d.topology {
        if b.source!="" && !b.patched {
            for slot,i in d.slots {
                if slot.state!=session.LIVE || slot.name!=b.source {continue}
                if local_patch(d,fmt.tprintf("connect /proc/%d/out/image /net/to/room/image",i)) {
                    b.patched=true
                    fmt.println("Stitch mounted",slot.name,i,"mix",local_patch(d,"connect /dev/mix /net/to/room/audio"))
                    break
                }
            }
        }
    }
    if app.provider==.Streaming {app.provider=pump_provider(d,s)}
    m:=&d.graph.media
    offers:[2]relay.Profile
    requests:[2]relay.Profile
    port:=m.tx[0].port
    if m.tx[0].epoch!=0 && int(port)<len(d.slots) && d.slots[port].epoch==m.tx[0].epoch {
        offers[0]=image_profile(d.slots[port].size,b.rate,b.formats)
    }
    if m.rx[0].epoch!=0 && int(m.rx[0].port)<len(d.slots) {
        requests[0]=image_profile(d.slots[m.rx[0].port].size,b.rate,b.formats)
    }
    if m.tx[1].src.token.generation!=0 {offers[1]=relay.live_audio(HAS_OPUS)}
    film:=session.movie_track(&d.graph,0)
    sound:=session.movie_track(&d.graph,1)
    external_image:=session.provider_track(&d.graph,0)
    external_audio:=session.provider_track(&d.graph,1)
    if external_image && b.provider.image!={} {
        offers[0]=b.provider.image
        offers[0].formats=b.formats
    }
    // Provider records are always 960 frames, including the PCM fallback.
    if external_audio && offers[1]!={} {offers[1]=relay.PROVIDER_AUDIO if HAS_OPUS else relay.PCM}
    if film {offers[0]=m.film.image}
    if sound {offers[1]=relay.OPUS_STEREO}
    if m.rx[1].src.token.generation!=0 {requests[1]=relay.live_audio(HAS_OPUS)}
    for offer,i in offers {
        if b.offers[i]!=offer {
            b.offers[i]=offer
            relay_control(s,{op=relay.OFFER,kind=u32le(i),profile=offer})
        }
        peer:=session.media_peer(&d.graph,i)
        req:=relay.Header{op=relay.REQUEST,kind=u32le(i),peer=u32le(peer),profile=requests[i]}
        if b.demands[i]!=req {
            b.demands[i]=req
            if i==0 {clear(&b.pixels)}
            relay_control(s,req)
        }
    }
    mixer:=&d.rack.sound.mixer
    live:=false
    for _,dst in b.outputs {if dst.header.kind==1 {live=true}}
    intrinsics.atomic_store(&mixer.broadcast.enabled,!external_audio && !sound && offers[1]!={} && live)
    intrinsics.atomic_store(&mixer.reception.enabled,requests[1]!={} && b.incoming[1].profile!={})
    samples:[relay.LIVE_FRAMES*2]i16le
    for audio.room_read(&mixer.broadcast,samples[:]) {
        if external_audio || sound || offers[1]=={} {continue}
        for v in samples {b.peak=max(b.peak,abs(f32(v))/32768)}
        for _,&dst in b.outputs {
            if dst.header.kind!=1 || dst.movie {continue}
            packet:=relay.assemble(&dst.audio_packet,dst.header.profile,samples[:])
            if len(packet)>0 {post_pcm(s,b,&dst,packet)}
        }
    }
    if b.file!=nil && !publish_film(d,s) {
        fmt.println("Stitch movie stopped")
        session.mount_movie(&d.graph,false)
        close_film(b)
    }
    if app.host==nil {return}
    if b.ticket!=nil && !dev.download_ready(b.gpu,b.ticket) {return}
    ticket:=b.ticket
    b.ticket=nil
    defer if ticket!=nil {dev.release_download(b.gpu,ticket)}
    if external_image || film || offers[0]=={} {return}
    outer:=&app.host.desktop
    if len(outer.children)==0 {return}
    tree:=outer.children[len(outer.keys)]
    key:=[2]u32{d.slots[port].handle,m.tx[0].epoch}
    if tree==nil || int(port)>=len(tree.keys) || tree.keys[port]!=key {return}
    defer start_preview(b,app,key,&tree.panes[port].target)
    if ticket==nil {return}
    dst,ok:=&b.outputs[b.grant]
    if !ok || b.key!=key {return}
    dim:=dst.header.profile
    packet:=make([]byte,relay.SIZE+int(dim.w)*int(dim.h)*4,context.temp_allocator)
    pixels:=packet[relay.SIZE:]
    if !dev.download_bytes(ticket,pixels) {return}
    for i:=0;i<len(pixels);i+=4 {pixels[i],pixels[i+2]=pixels[i+2],pixels[i]}
    post_image(s,b,dst,packet)
}

post_image :: proc(s:^q.Client,b:^Broadcast,dst:^Delivery,buffer:[]byte) {
    packet:=buffer
    pixels:=packet[relay.SIZE:]
    dim:=dst.header.profile
    h:=relay.Header{op=relay.DATA,grant=dst.header.grant}
    if b.provider.active && b.offers[1]==relay.PROVIDER_AUDIO {
        h.profile.hz=u32le(1+b.provider.records[1]*20)
    }
    if dim.formats==relay.VP8 {
        when HAS_VPX {
            compressed:=make([]byte,len(pixels),context.temp_allocator)
            n:=int(cj_encode(dst.encoder,raw_data(pixels),raw_data(compressed),i32(len(pixels))))
            if n<=0 {b.formats=relay.PIXELS;return}
            h.profile.h=u32le(compressed[0]&1==0)
            copy(pixels,compressed[:n])
            packet=packet[:relay.SIZE+n]
        }
    } else {
        delta:=make([]byte,len(pixels),context.temp_allocator)
        copy(delta[:4],pixels[:4])
        for i in 4..<len(delta) {delta[i]=pixels[i]-pixels[i-4]}
        small:[dynamic]byte
        defer delete(small)
        if deflate.compress_zlib(&small,delta,.Level_1)==nil && len(small)<len(delta) {
            packet=packet[:relay.SIZE+len(small)]
            copy(pixels,small[:])
        }
    }
    h.profile.w=u32le(len(packet)-relay.SIZE)
    copy(packet,relay.bytes(&h))
    if resource_send(s,packet) {
        b.sent[0]+=1
        dst.sent+=1
        dst.pending+=1
        if b.sent[0]%40==1 {fmt.println("Stitch duplex sent",b.sent,"received",b.received,"peak",b.peak,b.rx_peak,"drops",b.dropped)}
    }
}


// Start the next readback as soon as this one is consumed. Skip viewers
// without credit and serve the oldest eligible request first.
start_preview :: proc(b:^Broadcast,app:^Player,key:[2]u32,img:^dev.Image) {
    if img.view==nil || img.format!=.BGRA8Unorm {return}
    id:u32
    now:=time.tick_now()
    best:=time.Duration(-1)
    for g,dst in b.outputs {
        if dst.movie || dst.header.kind!=0 || dst.pending>=relay.limit(0,dst.header.profile) {continue}
        late:=time.tick_diff(dst.due,now)
        if late>best {best=late;id=g}
    }
    if id==0 {return}
    dst:=&b.outputs[id]
    // Preserve the phase when a display tick lands slightly after a deadline.
    period:=max(time.Duration(1),time.Second/time.Duration(dst.header.profile.hz))
    wait:=period if dst.due=={} else period-best%period
    dst.due=time.tick_add(now,wait)
    b.grant=id
    b.gpu=&app.host.screen.gpu
    b.key=key
    dim:=dst.header.profile
    b.ticket=p.preview_download(app.host,img,{u32(dim.w),u32(dim.h)})
}


// Retain at most one credit window per subscriber on a late ACK.
// Expire the oldest block rather than delaying every other listener.
post_pcm :: proc(s:^q.Client,b:^Broadcast,dst:^Delivery,pcm:[]byte) {
    credit:=relay.limit(1,dst.header.profile)
    if dst.pending>=credit {
        if len(dst.delayed)>=credit {
            ordered_remove(&dst.delayed,0)
            b.dropped[1]+=1
            dst.expired+=1
        }
        i:=len(dst.delayed)
        resize(&dst.delayed,i+1)
        copy(dst.delayed[i][:],pcm)
        return
    }
    packet:[relay.SIZE+relay.BLOCK]byte
    h:=relay.Header{op=relay.DATA,kind=1,grant=dst.header.grant,profile={w=u32le(len(pcm))}}
    if dst.header.profile==relay.TIMED_OPUS {
        // ACK drains the oldest queued block before removing it.
        index:=b.provider.records[1]-max(1,len(dst.delayed))
        h.profile.hz=u32le(index*20+1)
    }
    if dst.header.profile.formats&relay.OPUS!=0 {
        n:=encode_live(dst,pcm,packet[relay.SIZE:])
        if n<=0 {b.dropped[1]+=1;return}
        h.profile.w=u32le(n)
    } else {copy(packet[relay.SIZE:],pcm)}
    copy(packet[:],relay.bytes(&h))
    if resource_send(s,packet[:relay.SIZE+int(h.profile.w)]) {b.sent[1]+=1;dst.sent+=1;dst.pending+=1}
}
