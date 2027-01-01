#+build !freestanding
package playback

import "core:testing"
import "core:slice"

@(test)
board_vectors :: proc(t: ^testing.T) {
	// G.711 sign, saturation and both zero codes.
	u := []byte{0,128,127,255,0xd5,0x55}
	a: [6]i16
	decode(a[:],u,2)
	testing.expect(t,a == [6]i16{-32124,32124,0,0,716,-716})

	// BRR signed nibbles, arithmetic right shift, partial final block,
	// predictor history across blocks and the reserved high shifts.
	d := []byte{0x10,0x78,0x1f,0,0,0,0,0,0x07, 0x24,0x12,0x3f,0,0,0,0,0,0, 0xf0,0x8f,0,0,0,0,0,0,0}
	b: [34]i16
	decode(b[:],d,1)
	testing.expect(t,b[0] == 7 && b[1] == -8 && b[2] == 1 && b[3] == -1)
	testing.expect(t,b[16] == 8 && b[17] == 11 && b[18] == 16 && b[19] == 13)
	testing.expect(t,b[32] == -2048 && b[33] == -2048)
}

@(test)
fixture_lifetime :: proc(t: ^testing.T) {
	p: Graph
	asset := #load("fixture.fsng",[]byte)
	testing.expect(t,prepare(&p,asset) == "")
	defer destroy(&p)
	dst: [128]Stereo
	play(&p)
	render(&p,dst[:])
	testing.expect(t,abs(dst[24].x) > abs(dst[24].y))
	testing.expect(t,prepare(&p,asset) == "" && !p.playing && p.frame == 0)
	play(&p)
	testing.expect(t,seek(&p,0,0))
	render(&p,dst[:])
	testing.expect(t,p.frame == len(dst))
}

@(test)
edit_and_join :: proc(t: ^testing.T) {
    bytes:=#load("fixture.fsng",[]byte)
    storage:=make([]byte,len(bytes))
    defer delete(storage)
    copy(storage,bytes)
    scratch:[SCRATCH_BYTES]byte
    doc,issue:=open_document(storage,scratch[:])
    testing.expect(t,issue=="")
    if issue!="" {return}
    testing.expect(t,events(&doc,0)>0)
    testing.expect(t,!edit(&doc,0,-1,.Pitch,1))
    testing.expect(t,edit(&doc,0,0,.Pitch,1) && validate(storage)=="")
    testing.expect(t,string(storage)!=string(bytes))
    testing.expect(t,edit(&doc,0,0,.Pitch,-1) && string(storage)==string(bytes))

    a,b:Graph
    defer destroy(&a)
    defer destroy(&b)
    for g in ([2]^Graph{&a,&b}) {
        testing.expect(t,prepare(g,storage)=="")
        g.looping=true
        play(g)
    }
    expected:[4096]Stereo
    render(&a,expected[:])
    actual:[128]Stereo
    for _ in 0..<10 {
        render_at(&b,actual[:],3000)
        if b.frame==3128 {break}
    }
    testing.expect(t,b.frame==3128 && slice.equal(actual[:],expected[3000:3128]))
    render_at(&b,actual[:],3126)
    testing.expect(t,b.frame==3254 && slice.equal(actual[:],expected[3126:3254]))
    render_at(&b,actual[:],8)
    testing.expect(t,b.frame==136 && slice.equal(actual[:],expected[8:136]))
    for i in 0..<128 {pulse(&b,0,f32(i)/128)}
    testing.expect(t,b.stats.rows==1 && b.stats.ticks==b.tpl)
    pulse(&b,1,0)
    testing.expect(t,b.stats.rows==2)
}

@(test)
xm_vibrato_period :: proc(t: ^testing.T) {
    slot:[1]Channel
    g:Graph
    g.channels=slot[:]
    g.im.columns,g.im.xm=1,true
    cell: [12]byte
    cell[8],cell[9],cell[10]=u8(Effect.Vibrato),0x32,1
    for expected,tick in ([6]f32{0,0,-4,-8,-12,-14}) {
        g.tick=tick
        process_cell(&g,cell[:])
        testing.expect(t,slot[0].modulation==expected/64)
    }
}

@(test)
repeated_pattern_and_long_room :: proc(t: ^testing.T) {
    source := #load("fixture.fsng",[]byte)
    storage := slice.clone(source)
    defer delete(storage)
    scratch: [SCRATCH_BYTES]byte
    doc,issue := open_document(storage,scratch[:])
    testing.expect(t,issue == "")
    if issue != "" { return }
    testing.expect(t,orders(&doc) == 32 && event(&doc,0,0) == event(&doc,31,0))
    for column in Column {
        testing.expect(t,edit(&doc,0,0,column,1))
        testing.expect(t,validate(storage) == "")
    }
    copy(storage,source)
    g: Graph
    defer destroy(&g)
    testing.expect(t,prepare(&g,storage) == "")
    g.looping = true
    play(&g)
    expected,actual: [128]Stereo
    render_at(&g,expected[:],0)
    // No prior render history on the joining device. Recover the first
    // cycle once and skip a hundred exact repetitions.
    stop(&g)
    play(&g)
    target :: u64(101*32*RATE)
    for _ in 0..<3100 {
        render_at(&g,actual[:],target)
        if g.frame == target+128 { break }
        testing.expect(t,actual == [128]Stereo{})
    }
    testing.expect(t,g.frame == target+128 && g.stats.cycles == 101 && actual == expected)
}

@(test)
xm_pitch_memory :: proc(t:^testing.T) {
    c:[1]Channel
    g:Graph
    g.channels=c[:]
    g.im.columns,g.im.xm,g.tpl=1,true,5
    cell:[12]byte
    cell[8],cell[9],cell[10]=u8(Effect.Arpeggio),0x37,1
    for value,i in ([5]f32{0,3,0,7,3}) {
        g.tick=i
        process_cell(&g,cell[:])
        testing.expect(t,c[0].modulation==value)
    }
    for effect,i in ([3]Effect{.Porta_Up,.Porta_Down,.Porta_Up}) {
        cell[8],cell[9],cell[10]=u8(effect),u8(16+16*i),u8(i<2)
        for tick in 0..<2 {g.tick=tick;process_cell(&g,cell[:])}
    }
    testing.expect(t,c[0].pitch==0)
}
