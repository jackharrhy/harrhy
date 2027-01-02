package graphics

import "core:testing"

@(test)
retain_large_stitch_draw_list :: proc(t:^testing.T) {
    layers:Layers
    defer release_layers(&layers)
    batches:[65]Slug_Batch
    ops:[65]Layer_Draw
    for &batch,i in batches {
        batch.first_instance=u32(i)
        batch.instance_count=1
        ops[i]={.Slug,u32(i)}
    }
    frame:=Scene{dirty=true,ops=ops[:],slug={draw_dirty=1,instance_count=65,batches=batches[:]}}
    assert(retain(&layers,&frame,false))
    testing.expect_value(t,layers.glyphs[64].first,64)
    ops[0].index=65
    testing.expect(t,!retain(&layers,&frame,false))
    testing.expect_value(t,layers.order[0].index,0)
}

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
