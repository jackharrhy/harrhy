// Offline verification only. Generated signals contain no external media.
package main

import "core:fmt"
import "core:mem/virtual"
import "core:os"
import "../song"

fixture :: proc(path: string) -> bool {
	switch os.ext(path) {
	case ".xm": return save(path,xm_probe())
	case ".xrns": return save(path,xrns_probe())
	case ".fsng":
	case: fmt.eprintln("Choose a .xm, .xrns or .fsng destination"); return false
	}
	// One cycle of a 500 Hz test signal. The gaps and alternating pan make
	// it easy to check onset, transport and wiring with either scope channel.
	cycle: [96]i16
	for &s,i in cycle { s = i16(128*(24-abs((i+24)%96-48))) }
	ins := song.instrument("Signal")
	ins.samples = {{pcm=cycle[:], rate=48000, loop=.Forward, end=len(cycle), high=119, base=48, gain=256}}
	cells := []song.Cell{
		{note=49,instrument=1,volume=.Pan,level=48},
		{row=3,note=song.NOTE_OFF},
		{row=4,note=49,volume=.Pan,level=208},
		{row=7,note=song.NOTE_OFF},
	}
	orders := [32]song.Order{}
	s := song.Song{
		title="Stereo test", bpm=12000, lpb=4, tpl=12, tracks=1, buses=1, gain=256,
		orders=orders[:], patterns={{rows=8,cells=cells}}, instruments={ins},
	}
	p := song.pack(&s,.Pcm16)
	if p.err != "" { fmt.eprintln(p.err); return false }
	return save(path,p.data)
}

save :: proc(path: string, data: []byte) -> bool {
	if len(data) == 0 { return false }
	f,err := os.open(path,os.O_CREATE|os.O_EXCL|os.O_WRONLY,{.Read_User,.Write_User})
	if err != nil { fmt.eprintln(err); return false }
	defer os.close(f)
	n,why := os.write(f,data)
	return n == len(data) && why == nil
}

main :: proc() {
	arena: virtual.Arena
	defer virtual.arena_destroy(&arena)
	context.allocator = virtual.arena_allocator(&arena)
	context.temp_allocator = context.allocator
	if len(os.args) == 3 && os.args[1] == "fixture" {
		if !fixture(os.args[2]) { os.exit(1) }
		return
	}
	if len(os.args) == 2 || len(os.args) == 3 {
		lib := os.args[2] if len(os.args) == 3 else ""
		if !verify(os.args[1],lib) { os.exit(1) }
		return
	}
	fmt.eprintln("usage: probe fixture NEW.fsng|NEW.xm|NEW.xrns | probe SOURCE.xrns|SOURCE.xm [REFERENCE.wav | LIBOPENMPT]")
	os.exit(2)
}
