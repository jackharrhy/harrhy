package editor

import "core:unicode/utf8"

// Offsets and checkpoints are UTF-8 bytes. Motions and screen columns
// always use grapheme boundaries, including combining marks and ZWJ.
cluster :: proc(text:[]byte,i:int)->(int,int) {
    if i>=len(text) {return len(text),0}
    if text[i]<128 && (i+1==len(text) || text[i+1]<128) {return i+1,1}
    it:=utf8.decode_grapheme_iterator_make(string(text[i:]))
    part,g,ok:=utf8.decode_grapheme_iterate(&it)
    if !ok || len(part)==0 {return i+1,1}
    return i+len(part),max(1,g.width)
}
next_char :: proc(i:int)->int {j,_:=cluster(doc,i);return j}
prev_in :: proc(bytes:[]byte,i:int)->int {
    if i<=0 {return 0}
    if bytes[i-1]<128 {return i-1}
    j:=i
    for j>0 && bytes[j-1]!='\n' {j-=1}
    for j<i {
        n,_:=cluster(bytes,j)
        if n>=i {break}
        j=n
    }
    return j
}
prev_char :: proc(i:int)->int {return prev_in(doc,i)}
cells :: proc(a,b:int)->int {
    col:=0
    for i:=a;i<b; {
        n,w:=cluster(doc,i)
        col+=w
        i=n
    }
    return col
}
at_column :: proc(origin,column:int)->int {
    i,col:=origin,column
    for i<len(doc) && doc[i]!='\n' && col>0 {
        n,w:=cluster(doc,i)
        if w>col {break}
        col-=w
        i=n
    }
    return i
}
