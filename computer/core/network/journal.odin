// A journal window contains complete, consecutive commands. Only ticks with
// device changes or document receipts require an additional mount lookup.
package network

TIME_SAMPLE :: 0x314b4c43 // CLK1, journal envelope only
JOURNAL :: 0x314a4246 // FBJ1
ROW :: 1+len(Packet)

Journal :: struct {
    data: [dynamic]byte,
    cursor: int,
}

journal_offer :: proc(available:int, window:u64) -> int {
    // One congestion window, with room for the response header. A window
    // can shrink below a record during loss recovery. Still make progress.
    count:=max(1,(max(window,len(Packet))-len(Packet))/ROW)
    return int(min(u64(available),count,u64(max(u32))/ROW))
}

journal_write :: proc(dst:[]byte,m:Message,mounts:bool) {
    p:=encode(m)
    dst[0]=byte(mounts)
    copy(dst[1:ROW],p[:])
}

journal_reserve :: proc(j:^Journal,next,edge:u64,size:u32) -> []byte {
    if j.cursor!=len(j.data) || next==0 || edge<next || size==0 || size%ROW!=0 ||
       u64(size/ROW)>edge-next+1 || u64(size)>u64(max(int)) {return nil}
    if resize(&j.data,int(size))!=nil {return nil}
    j.cursor=0
    return j.data[:]
}

journal_pending :: proc(j:^Journal) -> bool {return j.cursor<len(j.data)}

journal_take :: proc(j:^Journal,next:u64) -> (Message,bool) {
    if !journal_pending(j) {return {status=.Pending},false}
    data:=j.data[j.cursor:][:ROW]
    m,why:=decode(data[1:])
    if data[0]>1 || why!=.OK || m.status!=.OK || m.kind!=.Input || m.tick!=next {
        return {status=.Malformed},false
    }
    j.cursor+=ROW
    return m,data[0]!=0
}
