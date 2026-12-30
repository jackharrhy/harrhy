package editor

query:[]byte
find_origin,query_len:int
finding,found:bool

start_find :: proc() {
    find_origin,query_len=caret,0
    finding,found,dirty=true,true,true
}

find_text :: proc(text:[]byte) {
    size:=query_len+len(text)
    if size>len(query) {
        next,err:=allocate(max(size,len(query)*2))
        if err!=.None {return}
        copy(next,query)
        query=next
    }
    for ch in text {
        if ch>=32 && ch!=127 {query[query_len]=ch;query_len+=1}
    }
    seek(find_origin,1)
}

repeat_find :: proc(dir:int) {
    if query_len==0 {return}
    seek(min(caret,anchor)+dir,dir)
}

// Wrap once. An empty query returns to the insertion point.
seek :: proc(origin,dir:int) {
    found=false
    i:=origin
    for _ in 0..=len(doc) {
        if i<0 {i=len(doc)}
        if i>len(doc) {i=0}
        if query_len<=len(doc)-i && string(doc[i:][:query_len])==string(query[:query_len]) {
            found=true
            anchor,caret=i,i+query_len
            if vim && mode==.Normal {anchor,caret=i+query_len,i}
            break
        }
        i+=dir
    }
    if !found && finding {caret,anchor=find_origin,find_origin}
    reveal()
}
