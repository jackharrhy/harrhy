package graphics

import "core:testing"

@(test)
overlapping_band_ranges :: proc(t: ^testing.T) {
    w: Writes
    defer release_writes(&w)
    a:=[8]byte{1,2,3,4,5,6,7,8}
    bytes:=[4]byte{9,10,11,12}
    difference(&w,2,0,a[:])
    difference(&w,3,8,bytes[:])
    _,same:=difference(&w,2,0,a[:])
    testing.expect(t,len(same)==0)
    difference(&w,3,4,bytes[:])
    _,restore:=difference(&w,2,0,a[:])
    testing.expect(t,len(restore)==len(a))
    offset,next:=difference(&w,3,4,bytes[:])
    testing.expect(t,offset==4 && len(next)==4)
}

@(test)
replay_storage :: proc(t: ^testing.T) {
    w: Writes
    defer release_writes(&w)
    data,gpu: [1024]byte
    for i in 0..<len(data) { data[i]=byte(i) }
    for idx in ([9]int{1,256,513,1023,700,130,0,0,513}) {
        data[idx]+=1
        offset,bytes:=difference(&w,5,0,data[:])
        testing.expect(t,offset%4==0 && len(bytes)%4==0 && len(bytes)>0)
        copy(gpu[offset:],bytes)
        testing.expect(t,gpu==data)
        _,same:=difference(&w,5,0,data[:])
        testing.expect(t,len(same)==0)
    }
}

@(test)
tile_overlap_and_resize :: proc(t:^testing.T) {
    grid:Tiles
    defer release_tiles(&grid)
    testing.expect(t,begin_tiles(&grid,{65,33},0))
    testing.expect(t,damage(&grid,{0,0,32,32}) && len(grid.words)==5)
    testing.expect(t,damage(&grid,{31,31,34,2}) && len(grid.words)==10)
    testing.expect(t,damage(&grid,{20,30,0,2}) && len(grid.words)==10)
    testing.expect(t,begin_tiles(&grid,{16,16},42))
    testing.expect(t,damage(&grid,{0,0,16,16}) && len(grid.words)==5 && grid.words[3]==42)
}
