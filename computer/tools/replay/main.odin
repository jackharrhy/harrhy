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
    if len(os.args)==4 && os.args[1]=="index" {return make_index(os.args[2],os.args[3])}
    if len(os.args)<6 || len(os.args)>8 {
        return "usage: replay index FILE PAGE_HASHES   or   replay send TICKET GAME.PIN VIEWER FILE|- [--resume]   or   replay receive TICKET GAME.PIN SOURCE FIRST_BLOCK DESTINATION [PAGE_HASHES]"
    }
    publish:=os.args[1]=="send"
    serving:=publish && len(os.args)==7 && os.args[6]=="--resume"
    if (publish && len(os.args)!=6 && !serving) || (!publish && (os.args[1]!="receive" || len(os.args)<7)) {return "unknown direction"}
    peer,valid:=strconv.parse_uint(os.args[4],10)
    if !valid || peer==0 || peer>uint(max(u32)) {return "choose a peer"}
    pin,err:=os.read_entire_file(os.args[3],context.temp_allocator)
    if err!=nil || len(pin)!=32 {return "invalid game pin"}
    source:=os.stdin
    profile:=m.RECORDS
    if !publish {
        start,ok:=strconv.parse_uint(os.args[5],10)
        if !ok || start>uint(max(u32)) {return "invalid replay offset"}
        profile.h=u32le(start)
    } else if os.args[5]!="-" {
        source,err=os.open(os.args[5])
        if err!=nil {return "cannot open local recording"}
    }
    defer {if source!=os.stdin {os.close(source)}}
    hashes:[]byte
    if !publish && len(os.args)==8 {
        hashes,err=os.read_entire_file(os.args[7],context.temp_allocator)
        if err!=nil || len(hashes)%size_of(m.Digest)!=0 ||
           int(profile.h)>=len(hashes)/size_of(m.Digest) {return "invalid trusted page index"}
    }
    // Reserve stdout for third-party transport diagnostics, even on close.
    // On POSIX a supervising process can provide an independent binary pipe.
    output:^os.File
    if !publish {
        if os.args[6]=="-" {
            when ODIN_OS==.Windows {return "use an output file on Windows"}

        } else {
            output,err=os.open(os.args[6],os.O_WRONLY|os.O_CREATE|os.O_EXCL,{.Read_User,.Write_User})
        }
        if err!=nil {return "cannot create replay destination"}
    }
    defer {if output!=nil {os.close(output)}}
    next:=profile.h
    first:=next
    for attempt:=0;;attempt+=1 {
        reason:=transfer(os.args[2],(cast(^[32]byte)raw_data(pin))^,peer,source,output,publish,serving,hashes,&next)
        if len(hashes)==0 || next==first || attempt>=4 {return reason}
        if reason!=LOST && !(attempt>0 && reason=="cannot connect to game over QUIC") {return reason}
        fmt.eprintln("Replay reconnect",attempt+1,"next verified boundary",next)
        time.sleep((100*time.Millisecond)<<uint(attempt))
    }
}

LOST :: "replay connection lost"

// The destination survives a new connection. Advance only after a complete,
// locally verified page reaches it. Never retry a denial or grant revocation.
transfer :: proc(invite:string,pin:m.Digest,peer:uint,source,output:^os.File,
                 publish,serving:bool,hashes:[]byte,next:^u32le) -> string {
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
    pending:=0
    done:=false
    last:=time.tick_now()
    progress:=last
    packet:[m.SIZE+1+m.PAGE]byte
    for !c.failed && !c.finished && time.tick_since(last)<60*time.Second {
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
                for pos:=1;pos<n; {
                    wrote:=write_block(output,payload[pos:])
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
            buf:=packet[m.SIZE+1:]
            count:int
            if window!=nil && u64(block)<window.head {
                count=recall(window,block,buf)
                if count<0 {return "live replay window expired"}
            } else {
                if source==os.stdin {count,err=os.read_full(source,buf)}
                else {count,err=os.read_full_at(source,buf,i64(block)*m.PAGE)}
                if err!=nil && err!=.EOF {return "cannot read recording"}
                if window!=nil {retain_page(window,buf[:count])}
            }
            done=count<m.PAGE
            packet[m.SIZE]=byte(done)
            h:=m.Header{op=m.DATA,kind=m.REPLAY,grant=grant,profile={w=u32le(count+1),h=block}}
            copy(packet[:],m.bytes(&h))
            if !send(c,packet[:m.SIZE+1+count]) {return "send failed"}
            pending+=1
            block+=1
            continue
        }
        if !publish && done && time.tick_since(last)>500*time.Millisecond {return ""}
        if len(hashes)>0 && !done && grant!=0 && time.tick_since(progress)>2*time.Second {return LOST}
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
