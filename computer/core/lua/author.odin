// Authoring calls run synchronously. Only copied, validated values leave the VM.
package lua

import "core:fmt"
import "core:math"
import "core:slice"
import "core:strings"
import "core:unicode/utf8"
import "../kv3"

Limits :: struct { memory: int, instructions: u64 }
Sample :: proc "c"(rawptr,f64,f64)->f64
when ODIN_OS == .Windows {
    foreign import lib "system:computer_lua_c.lib"
} else {
    foreign import lib "system:computer_lua_c"
}
@(default_calling_convention="c")
foreign lib {
    cj_author :: proc(src:rawptr,n,limit:int,fuel:i32,sample:Sample,user:rawptr,ok:^i32)->rawptr ---
    cj_release :: proc(L:rawptr) ---
    lua_type :: proc(L:rawptr,index:i32)->i32 ---
    lua_toboolean :: proc(L:rawptr,index:i32)->i32 ---
    lua_tonumberx :: proc(L:rawptr,index:i32,ok:^i32)->f64 ---
    lua_tolstring :: proc(L:rawptr,index:i32,n:^int)->[^]byte ---
    lua_topointer :: proc(L:rawptr,index:i32)->rawptr ---
    lua_next :: proc(L:rawptr,index:i32)->i32 ---
    lua_pushnil :: proc(L:rawptr) ---
    lua_settop :: proc(L:rawptr,index:i32) ---
}

quote :: proc(b:^strings.Builder,s:string) {
    strings.write_byte(b,'"')
    for c in transmute([]byte)s {
        if c<32 || c==34 || c==92 {fmt.sbprintf(b,"\\%03d",int(c))}
        else {strings.write_byte(b,c)}
    }
    strings.write_byte(b,'"')
}

literal :: proc(b:^strings.Builder,d:kv3.Document,i:int) {
    n:=d[i]
    switch n.kind {
    case .Null: strings.write_string(b,"nil")
    case .Bool: fmt.sbprintf(b,"%t",n.value.integer!=0)
    case .Int: fmt.sbprintf(b,"%d",n.value.integer)
    case .String: quote(b,n.value.text[0])
    case .Asset:
        strings.write_string(b,"{__kv3_type='ref',target=")
        quote(b,n.value.text[0])
        strings.write_string(b,",kind=")
        quote(b,n.value.text[1])
        strings.write_byte(b,'}')
    case .Float,.Vec2,.Vec3,.Color:
        m:=1 if n.kind==.Float else 2 if n.kind==.Vec2 else 3 if n.kind==.Vec3 else 4
        if m!=1 {strings.write_byte(b,'{')}
        for j in 0..<m {
            if j>0 {strings.write_byte(b,',')}
            buf:[350]byte
            strings.write_string(b,kv3.decimal_text(buf[:],n.value.vector[j]))
        }
        if m!=1 {strings.write_byte(b,'}')}
    case .Object,.Array:
        strings.write_byte(b,'{')
        for j:=i+1;j<n.next;j=d[j].next {
            if n.kind==.Object {
                strings.write_byte(b,'[')
                quote(b,d[j].key)
                strings.write_string(b,"]=")
            }
            literal(b,d,j)
            strings.write_byte(b,',')
        }
        strings.write_byte(b,'}')
    }
}

Reader :: struct {L:rawptr, remaining:int, path:[48]rawptr}
Entry :: struct {key:string,index:int,at:int}
text :: proc(l:rawptr,i:i32)->string {
    n:int
    p:=lua_tolstring(l,i,&n)
    return strings.clone(string(p[:n]))
}

read :: proc(r:^Reader,b:^kv3.Builder,key:string,depth:int)->string {
    if r.remaining<size_of(kv3.Node) {return "generator output too large"}
    r.remaining-=size_of(kv3.Node)
    l:=r.L
    switch lua_type(l,-1) {
    case 1: kv3.put(b,key,.Bool,{integer=i64(lua_toboolean(l,-1))})
    case 3:
        x:=lua_tonumberx(l,-1,nil)
        if math.is_nan(x)||math.is_inf(x){return "non-finite number"}
        if abs(x)<=1<<53 && x==math.trunc(x){kv3.put(b,key,.Int,{integer=i64(x)})}
        else {kv3.put(b,key,.Float,{vector={x,0,0,0}})}
    case 4:
        s:=text(l,-1)
        r.remaining-=len(s)
        if r.remaining<0 || !utf8.valid_string(s){return "invalid generator text"}
        kv3.put_text(b,key,s)
    case 5:
        if depth>=len(r.path){return "excessive generator nesting"}
        id:=lua_topointer(l,-1)
        for x in r.path[:depth]{if x==id{return "cyclic generator table"}}
        r.path[depth]=id
        entries:[dynamic]Entry
        children:kv3.Builder
        defer delete(entries)
        defer delete(children.nodes)
        lua_pushnil(l)
        for lua_next(l,-2)!=0 {
            e:=Entry{at=len(children.nodes)}
            switch lua_type(l,-2) {
            case 3:
                x:=lua_tonumberx(l,-2,nil)
                if !(x>=1 && x<=f64(max(i32))) || x!=math.trunc(x){return "invalid array index"}
                e.index=int(x)
            case 4:
                e.key=text(l,-2)
                r.remaining-=len(e.key)
                if len(e.key)==0 || !utf8.valid_string(e.key){return "invalid field name"}
            case: return "invalid generator key"
            }
            if issue:=read(r,&children,e.key,depth+1);issue!=""{return issue}
            append(&entries,e)
            lua_settop(l,-2)
        }
        slice.sort_by(entries[:],proc(a,b:Entry)->bool{return a.index<b.index || (a.index==b.index && a.key<b.key)})
        array:=len(entries)==0 || entries[0].index>0
        d:=children.nodes[:]
        at:=kv3.begin(b,key,.Array if array else .Object)
        for e,j in entries {
            if e.index!=(j+1 if array else 0){return "sparse or mixed generator table"}
            kv3.put_tree(b,e.key,d,e.at)
        }
        kv3.finish(b,at)
        doc:=b.nodes[:]
        tag:=kv3.text(doc,at,"__kv3_type")
        if tag=="ref" {
            value:=kv3.Value{text={kv3.text(doc,at,"target"),kv3.text(doc,at,"kind","res")}}
            resize(&b.nodes,at)
            kv3.put(b,key,.Asset,value)
        } else if tag!="" {
            count:=2 if tag=="vec2" else 3 if tag=="vec3" else 4 if tag=="color" else 0
            i:=kv3.get(doc,at,"v")
            if count==0 || i<0 || doc[i].kind!=.Array || doc[i].count!=count{return "invalid typed value"}
            p:[4]f64
            for j in 0..<count {
                x,ok:=kv3.as_number(doc,i+1+j)
                if !ok{return "invalid vector element"}
                p[j]=x
            }
            resize(&b.nodes,at)
            kv3.put(b,key,.Color if count==4 else .Vec3 if count==3 else .Vec2,{vector=p})
        }
    case: return "unsupported generator result"
    }
    return ""
}

run :: proc(code:string,limits:Limits,sample:Sample=nil,user:rawptr=nil)->(kv3.Document,string) {
    ok:i32
    l:=cj_author(raw_data(code),len(code),limits.memory,i32(min(limits.instructions/1000,u64(max(i32)))),sample,user,&ok)
    if l==nil{return nil,"cannot open generator VM"}
    defer cj_release(l)
    if ok==0 {
        if lua_type(l,-1)==4{return nil,text(l,-1)}
        return nil,"generator failed"
    }
    b:kv3.Builder
    r:=Reader{L=l,remaining=limits.memory}
    if err:=read(&r,&b,"",0);err!=""{return nil,err}
    return b.nodes[:],""
}
