package graphics

import "core:slice"

// The two band streams share one GPU allocation. Remember the last write to
// each stream without allocating a shadow of the sparse gap between them.
Writes :: struct {
    at: [6]u32,
    data: [6][dynamic]byte,
}

release_writes :: proc(w: ^Writes) {
    for data in w.data { delete(data) }
    w^ = {}
}

// Compare validated bytes, never guest pointers or an unverified hash. The
// returned subrange has the four-byte alignment required by QueueWriteBuffer.
difference :: proc(w: ^Writes, i: int, at: u32, data: []byte) -> (offset: u32, bytes: []byte) {
    old := w.data[i][:]
    if w.at[i]==at && slice.equal(old,data) { return at,nil }
    if i==2 || i==3 {
        other := 5-i
        if int(at)<int(w.at[other])+len(w.data[other]) && int(w.at[other])<int(at)+len(data) {
            clear(&w.data[other])
        }
    }
    lo,hi := 0,len(data)
    if w.at[i]==at {
        // Trim long unchanged runs in bulk. Preserve one write per stream.
        for lo+256<=min(len(old),hi) && slice.equal(old[lo:lo+256],data[lo:lo+256]) { lo+=256 }
        if len(old)==hi {
            for hi-lo>=256 && slice.equal(old[hi-256:hi],data[hi-256:hi]) { hi-=256 }
        }
    }
    w.at[i]=at
    if resize(&w.data[i],len(data))!=nil {
        clear(&w.data[i])
        return at,data
    }
    copy(w.data[i][:],data)
    return at+u32(lo),data[lo:hi]
}

// CPU damage binning. The work list is consumed directly by tiles.bento.
// [width, height, tile edge, paper, ...tile ids in row-major addressing].
Tiles :: struct {
    marked: [dynamic]bool,
    words: [dynamic]u32,
    cols: u32,
}

begin_tiles :: proc(t: ^Tiles, size: [2]u32, paper: u32) -> bool {
    edge : u32 = 32
    cols,rows := (size.x+edge-1)/edge,(size.y+edge-1)/edge
    if resize(&t.marked,int(cols)*int(rows))!=nil { return false }
    for &bit in t.marked { bit=false }
    clear(&t.words)
    t.cols=cols
    _,err := append(&t.words,size.x,size.y,edge,paper)
    return err==nil
}

// Input is a physical scissor, clipped to the retained target.
damage :: proc(t: ^Tiles, rect: [4]u32) -> bool {
    edge := t.words[2]
    if rect[2]==0 || rect[3]==0 { return true }
    for y in rect[1]/edge..<(rect[1]+rect[3]+edge-1)/edge {
        for x in rect[0]/edge..<(rect[0]+rect[2]+edge-1)/edge {
            tile:=y*t.cols+x
            if !t.marked[tile] {
                if _,err:=append(&t.words,tile); err!=nil { return false }
                t.marked[tile]=true
            }
        }
    }
    return true
}

release_tiles :: proc(t: ^Tiles) {
    delete(t.marked)
    delete(t.words)
    t^={}
}
