package player

import "core:os"
import "core:mem"
import "core:compress/deflate"
import "core:time"
import "core:fmt"
import q "../../../../core/network/quic"
import "../../../../shared/relay"
import "../../../../shared/session"

import audio "../audio"

HAS_OPUS :: #config(COMPUTER_OPUS,false)
when HAS_OPUS {
    foreign import opus_bridge "footbag.o"
    foreign opus_bridge {
        cj_opus_live_rate :: proc "c"(e:rawptr)->i32 ---
        opus_encoder_create :: proc "c"(rate,channels,application:i32,err:^i32)->rawptr ---
        opus_encoder_destroy :: proc "c"(e:rawptr) ---
        opus_encode :: proc "c"(e:rawptr,pcm:^i16le,frames:i32,data:[^]byte,capacity:i32)->i32 ---
        opus_decoder_create :: proc "c"(rate,channels:i32,err:^i32)->rawptr ---
        opus_decode :: proc "c"(d:rawptr,data:[^]byte,n:i32,out:^i16le,frames,fec:i32)->i32 ---
        opus_decoder_destroy :: proc "c"(d:rawptr) ---
    }
}

close_delivery :: proc(dst:Delivery) {
    if dst.sent>0 && !dst.movie {
        fmt.println("Stitch delivery",dst.header.peer,"kind",dst.header.kind,"sent",dst.sent,"audio expired",dst.expired,"video deferred",dst.skipped)
    }
    close_track(dst.encoder)
    when HAS_OPUS {if dst.audio_encoder!=nil {opus_encoder_destroy(dst.audio_encoder)}}
    delete(dst.delayed)
}

// A grant owns its own predictive state. Never leak history from a
// previous connection or wait for a slow subscriber on the audio thread.
encode_live :: proc(dst:^Delivery,pcm,out:[]byte)->int {
    when HAS_OPUS {
        if dst.audio_encoder==nil {
            err:i32
            OPUS_APPLICATION_AUDIO :: 2049
            OPUS_APPLICATION_RESTRICTED_LOWDELAY :: 2051
            mode:i32=OPUS_APPLICATION_RESTRICTED_LOWDELAY if dst.header.profile.hz==relay.LIVE_HZ else OPUS_APPLICATION_AUDIO
            dst.audio_encoder=opus_encoder_create(48000,2,mode,&err)
            if dst.audio_encoder==nil {return 0}
            if cj_opus_live_rate(dst.audio_encoder)!=0 {
                opus_encoder_destroy(dst.audio_encoder)
                dst.audio_encoder=nil
                return 0
            }
        }
        samples:[1920]i16le
        copy(mem.slice_to_bytes(samples[:]),pcm)
        return int(opus_encode(dst.audio_encoder,&samples[0],i32(len(pcm)/4),raw_data(out),relay.MAX_OPUS))
    } else {return 0}
}

close_opus :: proc(b:^Broadcast) {
    when HAS_OPUS {if b.opus!=nil {opus_decoder_destroy(b.opus);b.opus=nil}}
}

consume_unit :: proc(d:^Desktop,k:int,p:relay.Profile,payload:[]byte,stamp:relay.Profile)->bool {
    b:=&d.broadcast
    n:=len(payload)
    if !relay.fits(u32(k),p,n) {return false}
    if stamp.hz!=0 && b.epochs[k]!=stamp.formats {
        b.epochs[k]=stamp.formats
        if k==1 {close_opus(b);audio.room_flush(&d.rack.sound.mixer.reception)}
        fmt.println("Movie receiver",k,"epoch",b.epochs[k],"ms",stamp.hz-1)
    }
    if k==0 {
        size:=int(p.w)*int(p.h)*4
        clear(&b.pixels)
        if p.formats==relay.VP8 {
            when HAS_VPX {
                resize(&b.pixels,size)
                if cj_decode(b.decoder,raw_data(payload),i32(n),raw_data(b.pixels))==0 {
                    clear(&b.pixels)
                    b.formats=relay.PIXELS
                    return true
                }
            } else {return false}
        } else if n==size {append(&b.pixels,..payload)}
        else {
            if deflate.decompress_zlib(&b.pixels,payload,size,{max_output_size=size})!=nil || len(b.pixels)!=size {
                clear(&b.pixels)
                return false
            }
            for i in 4..<size {b.pixels[i]+=b.pixels[i-4]}
        }
        b.size={u32(p.w),u32(p.h)}
        b.seq+=1
    } else {
        block:[1920]i16le
        frames:=relay.audio_frames(p)
        if p.formats==relay.OPUS {
            when HAS_OPUS {
                if b.opus==nil {
                    err:i32
                    b.opus=opus_decoder_create(48000,2,&err)
                    if b.opus==nil {return false}
                }
                if opus_decode(b.opus,raw_data(payload),i32(n),&block[0],i32(frames),0)!=i32(frames) {return false}
                if stamp.h!=0 {return true}
            } else {return false}
        } else {copy(mem.slice_to_bytes(block[:]),payload)}
        for v in block[:2*frames] {b.rx_peak=max(b.rx_peak,abs(f32(v))/32768)}
        audio.room_write(&d.rack.sound.mixer.reception,block[:2*frames])
    }
    b.received[k]+=1
    return true
}

mount_film :: proc(d:^Desktop,path:string)->bool {
    f,err:=os.open(path)
    if err!=nil {return false}
    b:=&d.broadcast
    defer if b.file!=f {os.close(f)}
    size,issue:=os.file_size(f)
    if issue!=nil || size<=relay.MOVIE_HEADER {return false}
    header:[relay.MOVIE_HEADER]byte
    n,failure:=os.read_at(f,header[:],0)
    if failure!=nil || n!=len(header) {return false}
    length:=relay.index_size(header[:],u64(size))
    if length==0 {return false}
    data,alloc:=make([]byte,length)
    if alloc!=nil {return false}
    n,failure=os.read_at(f,data,0)
    m,ok:=relay.movie_open(data,u64(size))
    if failure!=nil || n!=length || !ok || !session.mount_movie(&d.graph,true) {delete(data);return false}
    if b.file!=nil {os.close(b.file)}
    b.file=f
    b.origin=time.tick_now()
    d.graph.media.film=m
    return true
}

close_film :: proc(b:^Broadcast) {
    close_opus(b)
    if b.file!=nil {os.close(b.file);b.file=nil}
}

publish_film :: proc(d:^Desktop,s:^q.Client)->bool {
    b:=&d.broadcast
    m:=&d.graph.media.film
    now:=u64(time.tick_since(b.origin)/time.Millisecond)
    if b.test_movie && len(b.outputs)>=6 {
        if b.connected_at==0 {b.connected_at=now}
        if m.epoch==1 && now>=b.connected_at+5000 {local_patch(d,"seek /dev/movie 20000")}
        if m.epoch==2 && now>=b.connected_at+10000 {local_patch(d,"seek /dev/movie 4000")}
    }
    if session.advance_movie(&d.graph,now) {fmt.println("Movie epoch",m.epoch,"playhead",m.first,"elapsed",now)}
    for &f,k in b.followers {
        if !b.local[k] || f.clock.epoch==0 || now>f.last+3*relay.PULSE_MS {continue}
        for {
            u,ok:=relay.next_unit(m,&f.cursor,k,now,f.clock)
            if !ok {break}
            payload:=make([]byte,u.size,context.temp_allocator)
            if !read_unit(b,u,payload) {
                b.local[k]=false
                relay_control(s,{op=relay.HAVE,kind=u32le(k),grant=b.incoming[k].grant})
                break
            }
            if !consume_unit(d,k,b.incoming[k].profile,payload,stamp(u)) {return false}
        }
    }
    for _,&dst in b.outputs {
        k:=int(dst.header.kind)
        if !dst.movie || dst.waiting || !session.movie_track(&d.graph,k) {continue}
        if dst.local {
            if tick,due:=relay.pulse(m,&dst.cursor,now);due {
                relay_control(s,{op=relay.CLOCK,kind=u32le(k),grant=dst.header.grant,profile=tick})
            }
            continue
        }
        for dst.pending<relay.limit(u32(k),dst.header.profile) {
            u,ok:=relay.next_unit(m,&dst.cursor,k,now,m.clock)
            if !ok {break}
            packet:=make([]byte,relay.SIZE+u.size,context.temp_allocator)
            if !read_unit(b,u,packet[relay.SIZE:]) {return false}
            h:=relay.Header{op=relay.DATA,kind=u32le(k),grant=dst.header.grant,profile=stamp(u)}
            if k==0 {h.profile.h=1}
            copy(packet,relay.bytes(&h))
            if !resource_send(s,packet) {return false}
            dst.pending+=1
            b.sent[k]+=1
        }
    }
    return true
}

stamp :: proc(u:relay.Unit)->relay.Profile {
    return {u32le(u.size),u32le(u.discard),u32le(u.ms+1),u32le(u.epoch)}
}

read_unit :: proc(b:^Broadcast,u:relay.Unit,data:[]byte)->bool {
    n,err:=os.read_at(b.file,data,i64(u.offset))
    return n==u.size && err==nil && relay.digest(data)==u.hash
}
