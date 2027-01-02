// Node has no WebTransport client. Give the test runner a binary pipe to
// the native transport. Negative lengths send bytes, positive lengths read
// bytes. A single write can carry a whole page of document records.
package main

import "core:encoding/endian"
import "core:encoding/hex"
import "core:os"
import "core:strconv"
import "core:strings"
import n "../../../../core/network"
import q "../../../../core/network/quic"

write :: proc(data:[]byte) -> bool {
    for at:=0;at<len(data); {
        count,err:=os.write(os.stdout,data[at:])
        if err!=nil || count<=0 {return false}
        at+=count
    }
    return true
}

run :: proc() -> bool {
    if len(os.args)!=5 {return false}
    port,ok:=strconv.parse_int(os.args[1])
    if !ok || port<1 || port>65535 {return false}
    path:=strings.clone_to_cstring(os.args[2])
    defer delete(path)
    hash,expected:n.Digest
    _,valid:=hex.decode_into_buffer(transmute([]byte)os.args[3],expected[:])
    if !valid || len(os.args[3])!=2*len(expected) || q.fb_quic_certificate(path,&hash[0])!=1 || hash!=expected {return false}
    c:q.Client
    if os.args[4]!="/session" && os.args[4]!="/room" {return false}
    route:=strings.clone_to_cstring(os.args[4])
    defer delete(route)
    if !q.dial(&c,i32(port),path,path=route) {return false}
    defer q.close(&c)
    if !write([]byte{1}) {return false}
    for {
        length:[4]byte
        size,err:=os.read_full(os.stdin,length[:])
        if size==0 && err==.EOF {return true}
        if size!=len(length) || err!=nil {return false}
        request:=int(i32(endian.unchecked_get_u32le(length[:])))
        remaining:=abs(request)
        buffer:[64*1024]byte
        for remaining>0 {
            part:=buffer[:min(remaining,len(buffer))]
            if request<0 {
                count,issue:=os.read_full(os.stdin,part)
                if issue!=nil || count!=len(part) ||
                   !q.send(&c.endpoint,{kind=.Stream,peer=c.peer,stream=c.stream,data=part}) {return false}
            } else if !q.read_exact(&c,part) || !write(part) {return false}
            remaining-=len(part)
        }
    }
}

main :: proc() {
    if !run() {os.exit(1)}
}
