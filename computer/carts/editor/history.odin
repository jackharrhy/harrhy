package editor

import "core:unicode/utf8"

// Splices reference offsets in a growable log, never addresses in a
// resizable document. A divergent edit reuses the discarded redo tail.
Splice :: struct {at,before,after,offset,caret:int, continuation:bool}
Journal :: struct {ops:[]Splice, bytes:[]byte, cursor,count:int}
normalized:[]byte

apply :: proc(a,b:int,text:[]byte) {
    n:=len(doc)-(b-a)+len(text)
    copy(active.data[a+len(text):n],doc[b:])
    copy(active.data[a:],text)
    doc=active.data[:n]
    caret=a+len(text)
}

replace :: proc(a,b:int,s:string,join:=false) {
    if a<0 || b<a || b>len(doc) || string(doc[a:b])==s || !utf8.valid_string(s) {return}
    j:=&active.undo
    offset:=0
    if j.cursor>0 {
        last:=j.ops[j.cursor-1]
        offset=last.offset+last.before+last.after
    }
    if j.cursor==len(j.ops) {
        n:=max(16,len(j.ops)*2)
        block,err:=allocate(n*size_of(Splice))
        if err!=.None {return}
        ops:=([^]Splice)(raw_data(block))[:n]
        copy(ops,j.ops)
        j.ops=ops
    }
    needed:=offset+(b-a)+len(s)
    if needed<offset || len(doc)-(b-a)+len(s)<0 {return}
    if needed>len(j.bytes) {
        data,err:=allocate(max(needed,2*len(j.bytes)))
        if err!=.None {return}
        copy(data,j.bytes[:offset])
        j.bytes=data
    }
    if reserve(active,len(doc)-(b-a)+len(s))!=.None {return}
    doc=active.data[:len(doc)]
    copy(j.bytes[offset:],doc[a:b])
    copy(j.bytes[offset+b-a:],s)
    j.ops[j.cursor]={a,b-a,len(s),offset,caret,join && j.cursor>0}
    j.cursor+=1
    j.count=j.cursor
    apply(a,b,transmute([]byte)s)
    changed()
}

travel :: proc(forward:bool) {
    j:=&active.undo
    if forward {
        if j.cursor==j.count {return}
        for {
            op:=j.ops[j.cursor]
            apply(op.at,op.at+op.before,j.bytes[op.offset+op.before:][:op.after])
            j.cursor+=1
            if j.cursor==j.count || !j.ops[j.cursor].continuation {break}
        }
    } else {
        if j.cursor==0 {return}
        for {
            j.cursor-=1
            op:=j.ops[j.cursor]
            apply(op.at,op.at+op.after,j.bytes[op.offset:][:op.before])
            caret=op.caret
            if !op.continuation {break}
        }
    }
    changed()
}

insert :: proc(text:[]byte,join:bool) {
    if len(text)*4>len(normalized) {
        next,err:=allocate(max(4*len(text),len(normalized)*2))
        if err!=.None {return}
        normalized=next
    }
    n:=0
    for ch,i in text {
        if ch=='\t' {n+=copy(normalized[n:],"    ")}
        else if ch=='\r' {
            if i+1==len(text) || text[i+1]!='\n' {normalized[n]='\n';n+=1}
        } else if ch=='\n' || ch>=32 && ch!=127 {normalized[n]=ch;n+=1}
    }
    if n>0 {replace(min(caret,anchor),max(caret,anchor),string(normalized[:n]),join)}
}
