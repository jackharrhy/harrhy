package stitch

import kv "computer:kv3"

HIT_INSTANCE :: 61
HIT_UNIQUE :: 62
HIT_NAME :: 63
HIT_SELECT_GROUP :: 64

naming:struct { active:bool, index,n:int, text:[128]byte }

in_group :: proc(path,group:string) -> bool { return path==group || below(path,group) }

reparent :: proc(path,base,next:string) -> string {
    if path==base { return next }
    return join_path(next,path[len(base)+1:])
}

accept_name :: proc() {
    defer naming={}
    if !editing() || naming.index>=doc.n { return }
    name:string
    if naming.n>0 {
        buf:=take(byte,naming.n)
        if buf==nil { return }
        copy(buf,naming.text[:naming.n])
        name=string(buf)
    }
    if naming.index>1 {
        remember()
        field:=&doc.nodes[naming.index]
        field.label=name
        if field.member!=0 {
            for &f in doc.nodes[2:doc.n] { if f.member==field.member { f.label=name } }
        }
    } else {
        if doc.folder=="" || name=="" { return }
        next:=join_path(parent_path(doc.folder),name)
        for f in doc.nodes[2:doc.n] {
            if in_group(f.path,next) { show_pick(name," already exists"); return }
        }
        remember()
        for &f in doc.nodes[2:doc.n] {
            if in_group(f.path,doc.folder) { f.path=reparent(f.path,doc.folder,next) }
        }
        doc.folder=next
    }
    revise()
}

fresh_name :: proc(base:string) -> string {
    buf:=take(byte,len(base)+16)
    if buf==nil { return "" }
    for serial:=u32(1);;serial+=1 {
        b:=kv.buffer(buf)
        kv.append(&b,base)
        kv.append(&b," ")
        kv.integer(&b,serial)
        path:=kv.written(&b)
        used:=false
        for f in doc.nodes[2:doc.n] {
            if in_group(f.path,path) { used=true; break }
        }
        if !used { return path }
    }
}

make_unique :: proc() {
    if doc.folder=="" { return }
    remember()
    for &f in doc.nodes[2:doc.n] {
        if in_group(f.path,doc.folder) { f.member,f.instance=0,0 }
    }
    revise()
}

// An instance expands to ordinary rows. Only internal connections and
// unexposed values are shared. External links and promoted knobs stay local.
instance_group :: proc() {
    if doc.folder=="" { return }
    member,instance:=u32(0),u32(0)
    count:=0
    for f in doc.nodes[2:doc.n] {
        member=max(member,f.member)
        instance=max(instance,f.instance)
        if in_group(f.path,doc.folder) { count+=1 }
    }
    if count==0 || !reserve_fields(doc.n+count) { return }
    path:=fresh_name(doc.folder)
    if path=="" { return }
    remember()
    at:=doc.n
    for &q in doc.queue[:doc.n] { q=0 }
    for &f,i in doc.nodes[2:doc.n] {
        if !in_group(f.path,doc.folder) { continue }
        if f.member==0 {
            member+=1
            f.member,f.instance=member,instance+1
        }
        dup:=f
        dup.id=0
        dup.instance=instance+2
        dup.path=reparent(f.path,doc.folder,path)
        doc.queue[i+2]=at
        doc.nodes[at]=dup
        at+=1
    }
    for &f in doc.nodes[doc.n:at] {
        for &src in f.row[1:4] { if doc.queue[src]!=0 { src=u32(doc.queue[src]) } }
    }
    doc.n=at
    doc.folder=parent_path(doc.folder)
    revise()
}

link_members :: proc(src,dst,j:int) -> bool {
    target:=doc.nodes[dst]
    old:=int(target.row[j+1])
    member:=doc.nodes[src].member if src!=0 else doc.nodes[old].member
    if target.member==0 || member==0 || target.instance!=doc.nodes[src if src!=0 else old].instance {
        doc.nodes[dst].row[j+1]=u32(src)
        return true
    }
    for &f,i in doc.nodes[2:doc.n] {
        if f.member!=target.member { continue }
        if src==0 { f.row[j+1]=0; continue }
        for peer,k in doc.nodes[2:doc.n] {
            if peer.member!=member || peer.instance!=f.instance { continue }
            if !compatible(k+2,i+2,j) {
                copy(doc.nodes,doc.undo[:doc.before])
                show_pick(f.path," / recursive or incompatible link")
                return false
            }
            f.row[j+1]=u32(k+2)
            break
        }
    }
    return true
}

set_control :: proc(f:^Field,value:u32) {
    f.row[4]=value
    if f.label!="" || f.member==0 { return }
    for &other in doc.nodes[2:doc.n] {
        if other.member==f.member { other.row[4]=value }
    }
}

mark_group :: proc(i:int) {
    path:=child_path(doc.nodes[i].path,doc.folder)
    flag:=!doc.nodes[i].marked
    for &f in doc.nodes[2:doc.n] { if in_group(f.path,path) { f.marked=flag } }
}
