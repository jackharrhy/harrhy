package stitch_session

import le "core:encoding/endian"
import "core:fmt"
import "core:strconv"
import "core:strings"
import res "../resource"

// The compositor is the only sender. Guest strings identify resources in
// its own namespace. Never parse a path as an address in the host OS.
graph_request :: proc(g:^Graph, slots:[]Slot, body:[]byte, shared:bool) {
    clear(&g.reply)
    status:=execute(g,slots,body,shared) if sync_endpoints(g,slots) else res.Status.Exhausted
    if status!=.Ok || len(g.reply)==0 {
        msg:=fmt.aprintf("%v",status)
        defer delete(msg)
        append(&g.reply,..transmute([]byte)msg)
    }
}

@(private)
execute :: proc(g:^Graph,slots:[]Slot,body:[]byte,shared:bool) -> res.Status {
    if len(body)<=8 {return .Invalid}
    rev:=le.unchecked_get_u64le(body)
    cmd:=string(body[8:])
    args:[4]string
    n:=0
    for arg in strings.split_iterator(&cmd," ") {
        if arg=="" {continue}
        if n==len(args) {return .Invalid}
        args[n]=arg
        n+=1
    }
    op,path,to:=args[0],args[1],args[2]
    if op=="ls" && n<=2 {
        children,status:=res.list(&g.ns,0,path)
        defer delete(children)
        if status!=.Ok {return status}
        for child,i in children {
            if i>0 {append(&g.reply,byte(' '))}
            append(&g.reply,..transmute([]byte)child)
        }
        return .Ok
    }
    if op=="close" && n==1 {res.close(&g.reader);return .Ok}
    if op=="read" && n==1 {return read_bytes(g,g.reader)}
    if op=="changed" && n==1 {
        changed,status:=res.changed(&g.ns,&g.reader)
        if status!=.Ok {return status}
        msg:="changed" if changed else "unchanged"
        append(&g.reply,..transmute([]byte)msg)
        return .Ok
    }
    if op=="open" && n==2 {
        file,status:=res.open(&g.ns,0,path,{.Read,.Observe})
        if status==.Ok {g.reader=file}
        return status
    }
    if (op=="cat" || op=="stat") && n==2 {
        f,status:=res.open(&g.ns,0,path,{.Observe})
        if status!=.Ok {return status}
        info,_:=res.stat(&g.ns,f)
        if info.kind==.Bytes {
            if op=="stat" {
                msg:=fmt.aprintf("Bytes   revision %d",info.revision)
                defer delete(msg)
                append(&g.reply,..transmute([]byte)msg)
                return .Ok
            }
            bytes,issue:=res.open(&g.ns,0,path,{.Read})
            if issue!=.Ok {return issue}
            return read_bytes(g,bytes)
        }
        if info.device!=.Pane {
            msg:=fmt.aprintf("%v  %v  %s  %s",info.device,info.kind,"input" if info.input else "output","streaming" if media_active(g,f.token) else "idle")
            defer delete(msg)
            append(&g.reply,..transmute([]byte)msg)
            return .Ok
        }
        line:=fmt.aprintf("%s  %v  %s  pin %d  epoch %d",slots[info.port].name,info.kind,"input" if info.input else "output",info.pin,info.epoch)
        defer delete(line)
        append(&g.reply,..transmute([]byte)line)
        return .Ok
    }
    if rev!=g.revision {return .Stale}
    if op=="seek" && n==3 && path=="/dev/movie" {
        if g.media.movie.generation==0 {return .Absent}
        ms,ok:=strconv.parse_uint(to,10)
        if !ok || u64(ms)>=u64(g.media.film.duration) {return .Invalid}
        g.media.seek_ms,g.media.seeking=u64(ms),true
        return .Ok
    }
    // Shared wall edits must go through the document authority.
    if shared && (g.media.source!="room" || (op!="connect" && op!="disconnect")) {return .Denied}
    if op=="write" && (n==3 || n==4) {
        key,ok:=res.canonical(path)
        if !ok || !strings.has_prefix(key,"env/") {return .Denied}
        // The graph revision guards routing. A document can have changed
        // since an editor last read it, even with a current graph.
        expected:u64
        if n==4 {
            expected,ok=strconv.parse_u64(args[3],10)
            if !ok {return .Invalid}
        }
        f,status:=res.open(&g.ns,0,key,{.Write})
        if status==.Absent {
            if expected!=0 {return .Conflict}
            _,issue:=res.publish(&g.ns,0,key,{.Read,.Observe,.Write,.Delegate},{kind=.Bytes})
            if issue!=.Ok {return issue}
            f,status=res.open(&g.ns,0,key,{.Write})
        }
        if status!=.Ok {return status}
        return res.write(&g.ns,f,transmute([]byte)to,expected)
    }
    if op=="unbind" && n==2 {
        key,ok:=res.canonical(path)
        if !ok {return .Invalid}
        scope,label,issue:=child_target(slots,key)
        if issue!=.Ok {return issue}
        key=label
        if scope==0 && (!strings.has_prefix(key,"mnt/") || strings.has_prefix(key,PARENT)) {return .Denied}
        if scope!=0 {key=fmt.aprintf("%s%s",PARENT,label)}
        defer if scope!=0 {delete(key)}
        f,status:=res.open(&g.ns,scope,key,{.Observe})
        if status!=.Ok {return status}
        return .Ok if res.revoke(&g.ns,f.token) else .Stale
    }
    if n!=3 {return .Invalid}
    if op=="bind" {
        key,ok:=res.canonical(to)
        if !ok {return .Invalid}
        scope,label,err:=child_target(slots,key)
        if err!=.Ok {return err}
        if scope==0 && (!strings.has_prefix(key,"mnt/") || key=="mnt/parent" || strings.has_prefix(key,PARENT)) {return .Denied}
        if scope==0 && library_alias(key) {
            source,valid:=res.canonical(path)
            if !valid || !strings.has_prefix(source,"lib/") {return .Denied}
            if strings.has_prefix(key,"mnt/font/") && !strings.has_prefix(source,"lib/font/") {return .Invalid}
            if strings.has_prefix(key,"mnt/theme/") && !strings.has_prefix(source,"lib/theme/") {return .Invalid}
        }
        if scope!=0 {key=fmt.aprintf("%s%s",PARENT,label)}
        defer if scope!=0 {delete(key)}
        src,status:=res.open(&g.ns,0,path,{.Observe,.Delegate})
        if status!=.Ok {return status}
        info,_:=res.stat(&g.ns,src)
        if scope!=0 && info.kind!=.Bytes {return .Unsupported}
        rights:=res.Rights{.Observe,.Connect}
        if info.kind==.Bytes {rights={.Read,.Observe}}
        f,issue:=res.open(&g.ns,0,path,rights+{.Delegate})
        if issue!=.Ok {return issue}
        _,issue=res.bind(&g.ns,f,scope,key,rights)
        return issue
    }
    if op!="connect" && op!="disconnect" {return .Invalid}
    a,x:=res.open(&g.ns,0,path,{.Connect})
    if x!=.Ok {return x}
    b,y:=res.open(&g.ns,0,to,{.Connect})
    if y!=.Ok {return y}
    if shared {
        src,_:=res.stat(&g.ns,a)
        dst,_:=res.stat(&g.ns,b)
        if src.device!=.Peer && dst.device!=.Peer {return .Denied}
    }
    _,issue:=connect(g,slots,a,b,op=="disconnect")
    return issue
}

@(private)
read_bytes :: proc(g:^Graph, f:res.File) -> res.Status {
    block:[256]byte
    for {
        n,status:=res.read(&g.ns,f,block[:],len(g.reply))
        if status!=.Ok {return status}
        append(&g.reply,..block[:n])
        if n<len(block) {return .Ok}
    }
}
