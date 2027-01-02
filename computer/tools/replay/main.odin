// A room participant with no GPU or emulator dependency. Only the operator
// chooses a local file or pipe. A peer can never supply an executable or path.
package main

import "core:fmt"
import "core:os"
import "core:strconv"
import "core:time"
import q "../../core/network/quic"
import game "../../server/game"
import m "../../shared/relay"

send :: proc(c:^q.Client, data:[]byte) -> bool {
    return q.send(&c.endpoint,{peer=c.peer,kind=.Stream,stream=max(u64),data=data})
}

// Build the page index from a trusted recording on the local system.
// An index supplied by the sender alongside the bytes proves nothing.
make_index :: proc(input,path:string) -> string {
    source,err:=os.open(input)
    if err!=nil {return "cannot open recording"}
    defer os.close(source)
    index,issue:=os.open(path,os.O_WRONLY|os.O_CREATE|os.O_EXCL,{.Read_User,.Write_User})
    if issue!=nil {return "cannot create page index"}
    defer os.close(index)
    page:[m.PAGE]byte
    for {
        n,failure:=os.read_full(source,page[:])
        if failure!=nil && failure!=.EOF {return "cannot index recording"}
        digest:=m.digest(page[:n])
        count,result:=os.write(index,digest[:])
        if result!=nil || count!=len(digest) {return "cannot write index"}
        if n<m.PAGE {return ""}
    }
}

run :: proc() -> string {
    args:=os.args
    interval:time.Duration
    if len(args)>=8 && args[len(args)-2]=="--rate-kbps" {
        rate,ok:=strconv.parse_uint(args[len(args)-1],10)
        if args[1]!="send" || !ok || rate==0 || rate>uint(max(u32)) {return "invalid publisher rate"}
        interval=8*(m.PAGE+m.SIZE+1)*time.Millisecond/time.Duration(rate)
        args=args[:len(args)-2]
    }
    key:[]byte
    if len(args)>=8 && args[len(args)-2]=="--live-key" {
        secret,issue:=os.read_entire_file(args[len(args)-1],context.temp_allocator)
        if issue!=nil || len(secret)!=32 {return "expected a one-use 32-byte live key"}
        key=secret
        args=args[:len(args)-2]
    }
    if len(key)==0 && len(args)==4 && args[1]=="index" {return make_index(args[2],args[3])}
    if len(args)<6 || len(args)>8 {
        return "usage: replay index FILE PAGE_HASHES   or   replay send TICKET GAME.PIN VIEWER FILE|- [--resume] [--live-key KEY] [--rate-kbps RATE]   or   replay receive TICKET GAME.PIN SOURCE FIRST_BLOCK DESTINATION [PAGE_HASHES | --live-key KEY]"
    }
    publish:=args[1]=="send"
    serving:=publish && len(args)==7 && args[6]=="--resume"
    if (publish && len(args)!=6 && !serving) || (!publish && (args[1]!="receive" || len(args)<7)) {return "unknown direction"}
    if len(key)>0 && ((publish && (args[5]!="-" || !serving)) || (!publish && (len(args)!=7 || args[5]!="0"))) {
        return "live replay requires a resumable pipe and a receiver starting at zero"
    }
    peer,valid:=strconv.parse_uint(args[4],10)
    if !valid || peer==0 || peer>uint(max(u32)) {return "choose a peer"}
    pin,err:=os.read_entire_file(args[3],context.temp_allocator)
    if err!=nil || len(pin)!=32 {return "invalid game pin"}
    source:=os.stdin
    profile:=m.RECORDS
    if !publish {
        start,ok:=strconv.parse_uint(args[5],10)
        if !ok || start>uint(max(u32)) {return "invalid replay offset"}
        profile.h=u32le(start)
    } else if args[5]!="-" {
        source,err=os.open(args[5])
        if err!=nil {return "cannot open local recording"}
    }
    defer {if source!=os.stdin {os.close(source)}}
    hashes:[]byte
    if !publish && len(args)==8 {
        hashes,err=os.read_entire_file(args[7],context.temp_allocator)
        if err!=nil || len(hashes)%size_of(m.Digest)!=0 ||
           int(profile.h)>=len(hashes)/size_of(m.Digest) {return "invalid trusted page index"}
    }
    // Reserve stdout for third-party transport diagnostics, even on close.
    // On POSIX a supervising process can provide an independent binary pipe.
    output:^os.File
    if !publish {
        if args[6]=="-" {
            when ODIN_OS==.Windows {return "use an output file on Windows"}

        } else {
            output,err=os.open(args[6],os.O_WRONLY|os.O_CREATE|os.O_EXCL,{.Read_User,.Write_User})
        }
        if err!=nil {return "cannot create replay destination"}
    }
    defer {if output!=nil {os.close(output)}}
    next:=profile.h
    first:=next
    for attempt:=0;;attempt+=1 {
        reason:=transfer(args[2],(cast(^[32]byte)raw_data(pin))^,peer,source,output,publish,serving,hashes,key,interval,&next)
        if (len(hashes)==0 && len(key)==0) || next==first || attempt>=4 {return reason}
        if reason!=LOST && !(attempt>0 && reason=="cannot connect to game over QUIC") {return reason}
        fmt.eprintln("Replay reconnect",attempt+1,"next verified boundary",next)
        time.sleep((100*time.Millisecond)<<uint(attempt))
    }
}

LOST :: "replay connection lost"

// The destination survives a new connection. Advance only after a complete,
// locally verified page reaches it. Never retry a denial or grant revocation.
transfer :: proc(invite:string,pin:m.Digest,peer:uint,source,output:^os.File,
                 publish,serving:bool,hashes,key:[]byte,interval:time.Duration,next:^u32le) -> string {
    profile:=m.RECORDS
    profile.h=next^
    err:os.Error
    client:game.Client
    defer game.leave(&client)
    if reason:=game.join(&client,invite,pin,announce=false,media_only=true);reason!="" {return reason}
    if client.hosted || client.seat==u32(peer) || peer>uint(client.seats) {return "invalid participant"}
    c:=&client.socket
    if !send(c,transmute([]byte)string("CJRM2")) {return "media stream unavailable"}
    window:^Window
    if publish && serving && source==os.stdin {window=new(Window)}
    defer {if window!=nil {free(window)}}
    grant,block:u32le
    previous:time.Tick
    pending:=0
    done:=false
    last:=time.tick_now()
    progress:=last
    packet:[m.SIZE+1+m.PAGE]byte
    // The operator may still be booting a live source. Refresh the
    // identical request until its first grant to keep the private session
    // active without reconnecting, seeking, or extending the boot deadline.
    waiting:=false
    refreshed:=last
    for !c.failed && !c.finished {
        if waiting {
            if time.tick_since(last)>=3*time.Minute {return "live publisher did not start"}
            if time.tick_since(refreshed)>=10*time.Second {
                request:=m.Header{op=m.REQUEST,kind=m.REPLAY,peer=u32le(peer),profile=profile}
                if !send(c,m.bytes(&request)) {return "cannot renew live request"}
                refreshed=time.tick_now()
            }
        } else if time.tick_since(last)>=60*time.Second {break}
        q.fill(c,0)
        if len(c.rest)!=0 {return "unexpected room message"}
        data:=c.resource_bytes[:]
        for len(data)>=m.SIZE {
            h:=m.read(data)
            n:=int(h.profile.w) if h.op==m.DATA else 0
            if n>m.PAGE+1 {return "oversize block"}
            if len(data)<m.SIZE+n {break}
            payload:=data[m.SIZE:m.SIZE+n]
            data=data[m.SIZE+n:]
            if h.op==m.HELLO {
                offer:=m.Header{op=m.OFFER,kind=m.REPLAY,profile=profile}
                if !publish {offer.op=m.REQUEST;offer.peer=u32le(peer)}
                if !send(c,m.bytes(&offer)) {return "cannot open replay"}
                if !publish && len(key)>0 && next^==0 {
                    waiting=true
                    last=time.tick_now()
                    refreshed=last
                }
                continue
            }
            if h.op==m.OFFER {continue}
            if h.kind!=m.REPLAY {return "unexpected subscription"}
            switch h.op {
            case m.START,m.MOUNT:
                if h.profile=={} {
                    if grant!=0 && h.grant==grant {
                        if !serving {return "" if !publish && done else "grant revoked"}
                        // Releasing a mount cancels its unsatisfied credit.
                        grant,block,pending,done=0,0,0,false
                        last=time.tick_now()
                    }
                    continue
                }
                if h.peer!=u32le(peer) {continue}
                if (h.op==m.START)!=publish || h.grant==0 || grant!=0 || !m.replay_profile(h.profile) ||
                   (!publish && profile!=h.profile) {return "invalid mount"}
                waiting=false
                grant,block=h.grant,h.profile.h
                progress=time.tick_now()
                if publish && source==os.stdin {
                    if window==nil && block!=0 {return "live input cannot seek"}
                    if window!=nil && !can_resume(window,block) {return "live replay window expired"}
                }
                fmt.eprintln("Replay grant",grant,"first block",block)
            case m.ACK:
                if !publish || h.grant!=grant || pending==0 {return "invalid credit"}
                pending-=1
                if done && pending==0 {return ""}
            case m.DATA:
                if done || publish || grant==0 || h.grant!=grant || h.profile.h!=block ||
                   !m.fits(m.REPLAY,profile,n) || payload[0]>1 ||
                   (payload[0]==0)!=(n==m.PAGE+1) {return "invalid replay block"}
                if len(hashes)>0 && !trusted_page(hashes,block,payload[1:],payload[0]==1) {
                    return "untrusted replay page"
                }
                contents:=payload[1:]
                if len(key)>0 {
                    ok:bool
                    contents,ok=open_page(contents,block,key)
                    if !ok {return "invalid live replay page"}
                }
                if block==max(u32le) {return "replay too long"}
                for pos:=0;pos<len(contents); {
                    wrote:=write_block(output,contents[pos:])
                    if wrote<=0 {return "output closed"}
                    pos+=wrote
                }
                block+=1
                next^=block
                progress=time.tick_now()
                ack:=m.Header{op=m.ACK,kind=m.REPLAY,grant=grant}
                if !send(c,m.bytes(&ack)) {return "cannot acknowledge"}
                if payload[0]==1 {
                    // Keep the link alive until the owner drains the final credit.
                    done=true
                }
            case:return "unexpected replay operation"
            }
            last=time.tick_now()
        }
        copy(c.resource_bytes[:],data)
        resize(&c.resource_bytes,len(data))
        if publish && grant!=0 && !done && pending<m.PAGES_IN_FLIGHT {
            // Gate the actual page submission, including replayed pipe
            // pages. Never accumulate unused credit while disconnected.
            if interval>0 && previous!={} && time.tick_since(previous)<interval {
                time.sleep(time.Millisecond)
                continue
            }
            buf:=packet[m.SIZE+1:]
            count:int
            if window!=nil && u64(block)<window.head {
                count=recall(window,block,buf)
                if count<0 {return "live replay window expired"}
            } else {
                if len(key)>0 {
                    count,err=os.read_full(source,buf[LIVE_PREFIX:])
                    if err!=nil && err!=.EOF {return "cannot read live source"}
                    count+=LIVE_PREFIX
                    seal_page(buf[:count],block,key)
                } else if source==os.stdin {count,err=os.read_full(source,buf)}
                else {count,err=os.read_full_at(source,buf,i64(block)*m.PAGE)}
                if err!=nil && err!=.EOF {return "cannot read recording"}
                if window!=nil {retain_page(window,buf[:count])}
            }
            if block==max(u32le) {return "replay too long"}
            done=count<m.PAGE
            packet[m.SIZE]=byte(done)
            h:=m.Header{op=m.DATA,kind=m.REPLAY,grant=grant,profile={w=u32le(count+1),h=block}}
            copy(packet[:],m.bytes(&h))
            if !send(c,packet[:m.SIZE+1+count]) {return "send failed"}
            previous=time.tick_now()
            pending+=1
            block+=1
            continue
        }
        if !publish && done && time.tick_since(last)>500*time.Millisecond {return ""}
        if !publish && (len(hashes)>0 || len(key)>0) && !done && grant!=0 && next^>0 && time.tick_since(progress)>2*time.Second {return LOST}
        time.sleep(time.Millisecond)
    }
    if c.failed && !done && !c.finished {return LOST}
    return "replay interrupted"
}

// One SHA-256 per block, including a final empty block for exact multiples.
trusted_page :: proc(hashes:[]byte,block:u32le,bytes:[]byte,final:bool) -> bool {
    width :: size_of(m.Digest)
    count:=len(hashes)/width
    if int(block)>=count || final!=(int(block)==count-1) ||
       len(bytes)>m.PAGE || final!=(len(bytes)<m.PAGE) {return false}
    expected:m.Digest
    copy(expected[:],hashes[int(block)*width:][:width])
    return m.digest(bytes)==expected
}

main :: proc() {
    if reason:=run();reason!="" {fmt.eprintln(reason);os.exit(1)}
}
