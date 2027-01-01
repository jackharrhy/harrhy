// A non-rendering participant. The room owns all commits, including those
// from this process. Only the invitation holder opens the QUIC connection.
package game

import "core:os"
import "core:slice"
import "core:encoding/endian"
import "core:fmt"
import n "../../core/network"
import q "../../core/network/quic"
import "../../sdk/odin/canvas"
import doc "../../shared/composition"

Attachment :: struct {
    board,node,generation:u32le,
    checkpoint:[]byte,
    score:doc.Document,
    cursor:u64,
}
Delta :: struct {index,before,after:u32le}

receive_publications :: proc(c:^Client,a:^Attachment)->(bool,string) {
    changed:=false
    for {
        reply:=q.request(&c.socket,{kind=.Read,player=c.seat,action=DOC_PUBLICATION,sequence=a.cursor})
        if reply.status!=.OK || reply.action!=DOC_PUBLICATION {return false,"document access denied or connection lost"}
        if reply.argument==0 {return changed,""}
        if reply.sequence!=a.cursor+1 || reply.argument>u32(max(i32)) {return false,"invalid publication cursor"}
        body:=make([]byte,int(reply.argument))
        defer delete(body)
        if !q.read_exact(&c.socket,body) || !canvas.batch(body) {return false,"incomplete document update"}
        a.cursor=reply.sequence
        h:=canvas.record(body)
        if h.kind==canvas.ASSET {
            size:=canvas.asset_size(h,len(body)/size_of(canvas.Change)-1)
            if size<=72 {continue}
            data:=make([]byte,size)
            if !canvas.read_asset(body,data) {delete(data);return false,"invalid document"}
            raw:=data[72:]
            xm,count:=doc.scan(raw,dense=true)
            if count==0 && (len(raw)<4 || string(raw[:4])!="PAT1") {
                delete(data)
                if h.board==a.board && h.node==a.node {return false,"document replaced"}
                continue
            }
            if a.checkpoint!=nil && (h.board!=a.board || h.node!=a.node) {
                delete(data)
                return false,"multiple compositions, refusing ambiguous attachment"
            }
            if a.checkpoint!=nil {delete(a.checkpoint)}
            a.board,a.node,a.generation,a.checkpoint,a.score=h.board,h.node,u32le(reply.tick),data,xm
            changed=true
        } else if h.board==a.board && h.node==a.node {
            for i:=0;i<len(body);i+=size_of(canvas.Change) {
                op:=canvas.record(body[i:])
                if op.x!=a.generation {return false,"stale asset"}
                at:=int(op.property)-72
                if op.kind==canvas.CELL_EDIT {at=doc.offset(&a.score,doc.address(u32(op.property)))}
                if at<0 || at>=len(a.checkpoint)-72 {return false,"invalid field"}
                a.checkpoint[72+at]=u8(op.y)
                changed=true
            }
        }
    }
}

// stdin carries length-prefixed lists of source field changes. stdout sends
// one initial document followed by changes only. Never pass room secrets to a cart.
editor :: proc(invite:string,pin:n.Digest)->string {
    c:Client
    defer leave(&c)
    if err:=join(&c,invite,pin,false);err!="" {return err}
    a:Attachment
    defer {if a.checkpoint!=nil {delete(a.checkpoint)}}
    known:[]byte
    defer {if known!=nil {delete(known)}}
    batch:[dynamic]canvas.Change
    defer delete(batch)
    delta:[dynamic]Delta
    defer delete(delta)
    generation:u32le
    for {
        free_all(context.temp_allocator)
        header:[4]byte
        if nread,err:=os.read_full(os.stdin,header[:]);err!=nil || nread!=4 {return ""}
        size:=int(endian.unchecked_get_u32le(header[:]))
        if size%size_of(Delta)!=0 || size/size_of(Delta)>len(known) {return "invalid document gesture"}
        resize(&delta,size/size_of(Delta))
        if size>0 {
            if nread,err:=os.read_full(os.stdin,slice.reinterpret([]byte,delta[:]));err!=nil || nread!=size {return "short gesture"}
        }
        changed,err:=receive_publications(&c,&a)
        if err!="" {return err}
        if generation!=0 && generation!=a.generation {return "document replaced"}
        if a.checkpoint==nil {if !write_block(nil) {return ""};continue}
        current:=a.checkpoint[72:]
        if known==nil {
            known=slice.clone(current)
            generation=a.generation
            if !write_block(known) {return ""}
            continue
        }
        if size>0 {
            clear(&batch)
            for field in delta {
                j:=int(field.index)
                if j>=len(current) || field.after>255 || field.before!=u32le(current[j]) {return "conflicting edit"}
                op:=canvas.Change{a.board,canvas.ASSET_EDIT,a.node,u32le(72+j),a.generation,field.after}
                if a.score.count>0 {
                    k,ok:=doc.locate(&a.score,j)
                    if !ok {return "read-only field"}
                    op.kind,op.property,op.y=canvas.CELL_EDIT,u32le(k),field.before<<8|field.after
                }
                append(&batch,op)
            }
            data:=slice.reinterpret([]byte,batch[:])
            if !upload_payload(&c,data) {return "upload rejected"}
            c.sequence+=1
            m:=q.request(&c.socket,{kind=.Input,action=STUDIO_ACTION,player=c.seat,sequence=c.sequence,argument=u32(len(data))})
            if m.status!=.OK {return fmt.tprintf("edit refused (%v)",m.status)}
            if _,why:=receive_publications(&c,&a);why!="" {return why}
            if a.generation!=generation {return "document replaced"}
            for f in delta {if u32le(current[f.index])!=f.after {return "edit was superseded or rejected"}}
            changed=true
        }
        clear(&delta)
        if changed {
            for value,i in current {
                if value==known[i] {continue}
                append(&delta,Delta{u32le(i),u32le(known[i]),u32le(value)})
                known[i]=value
            }
        }
        if !write_block(slice.reinterpret([]byte,delta[:])) {return ""}
    }
}
