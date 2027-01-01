package main

import "core:dynlib"
import "core:fmt"
import "core:math"
import "core:os"
import "../wave"
import playback "../../../shared/song"

// Optional local libopenmpt C ABI. No library dependency in the player.
OpenMPT :: struct {
	handle: dynlib.Library,
	create_from_memory2: proc "c"(rawptr,uintptr,rawptr,rawptr,rawptr,rawptr,rawptr,rawptr,rawptr) -> rawptr,
	destroy: proc "c"(rawptr),
	set_render_param: proc "c"(rawptr,i32,i32) -> i32,
	ctl_set_text: proc "c"(rawptr,cstring,cstring) -> i32,
	read_interleaved_float_stereo: proc "c"(rawptr,i32,uintptr,^f32) -> uintptr,
	get_current_order: proc "c"(rawptr) -> i32,
	get_current_row: proc "c"(rawptr) -> i32,
}

reference :: proc(path: string, src: []byte, rows: []Row, frames: u64, graph: ^playback.Graph) -> bool {
	lib: OpenMPT
	n,ok := dynlib.initialize_symbols(&lib,path,"openmpt_module_","handle")
	if !ok || n != 7 { fmt.eprintln("libopenmpt load failed",dynlib.last_error()); return false }
	defer dynlib.unload_library(lib.handle)
	m := lib.create_from_memory2(raw_data(src),uintptr(len(src)),nil,nil,nil,nil,nil,nil,nil)
	if m == nil { return false }
	defer lib.destroy(m)
	// Linear interpolation, no volume ramping or end fade. Query the order
	// and row after each sample, before the next call can rewind at EOF.
	if lib.set_render_param(m,3,2) == 0 || lib.set_render_param(m,4,0) == 0 ||
	   lib.ctl_set_text(m,"play.at_end","stop") == 0 { return false }
	ref: [dynamic]Row
	block: [1]playback.Stereo
	playback.stop(graph)
	playback.play(graph)
	actual: [128]playback.Stereo
	product, power, error := f64(0),f64(0),f64(0)
	at: u64
	metrics: Metrics
	for at < 3600*playback.RATE {
		got := lib.read_interleaved_float_stereo(m,playback.RATE,len(block),&block[0][0])
		if got == 0 { break }
		if at%len(actual) == 0 { playback.render(graph,actual[:]) }
		for value,i in actual[at%len(actual)] {
			x,y := f64(value),f64(block[0][i])
			product += x*y
			power += x*x
			error += (x-y)*(x-y)
		}
		order,row := int(lib.get_current_order(m)),int(lib.get_current_row(m))
		if len(ref) == 0 || ref[len(ref)-1].order != order || ref[len(ref)-1].row != row {
			append(&ref,Row{at,order,row,0})
		}
		for sample in block[:got] { ref[len(ref)-1].energy += measure(&metrics,sample) }
		at += u64(got)
	}
	matches,drift := 0,0
	aa,bb,ab := f64(0),f64(0),f64(0)
	for r,i in ref {
		if i >= len(rows) || r.order != rows[i].order || r.row != rows[i].row { continue }
		matches += 1
		drift = max(drift,abs(int(r.frame)-int(rows[i].frame)))
		aa += r.energy
		bb += rows[i].energy
		ab += math.sqrt(r.energy*rows[i].energy)
	}
	fmt.eprintln("libopenmpt frames",at,"duration delta",i64(frames)-i64(at),"rows",len(ref),"same-position matches",matches,
	             "max row delta (frames)",drift,"peak",metrics.peak,"full scale",metrics.rails)
	if aa*bb > 0 { fmt.eprintln("row energy-root cosine",ab/math.sqrt(aa*bb)) }
	if power > 0 && metrics.energy > 0 {
		fmt.eprintln("waveform cosine",product/math.sqrt(power*metrics.energy),
		             "least-squares gain",product/power,"raw RMS error",math.sqrt(error/f64(at*2)))
	}
	return matches == len(rows) && matches == len(ref) && (metrics.energy > 0) == (power > 0) && drift == 0 && at == frames
}

// The render has no event metadata. Compare time-aligned stereo energy over
// the actual song rows, accounting for the source WAV's native sample rate.
reference_wav :: proc(path: string, rows: []Row, frames: u64) -> bool {
	data,err := os.read_entire_file(path,context.allocator)
	if err != nil { fmt.eprintln(err); return false }
	pcm,why := wave.wav(data,stereo=true)
	if why != "" { fmt.eprintln(why); return false }
	metrics: Metrics
	aa,bb,ab := f64(0),f64(0),f64(0)
	cursor := 0
	for r,i in rows {
		end := rows[i+1].frame if i+1 < len(rows) else frames
		stop := min(len(pcm.samples)/2,int((end*u64(pcm.rate)+playback.RATE/2)/playback.RATE))
		power := f64(0)
		for cursor < stop {
			y := pcm.samples[cursor*2:][:2]
			power += measure(&metrics,{f32(y[0])/32768,f32(y[1])/32768})
			cursor += 1
		}
		aa += power
		bb += r.energy
		ab += math.sqrt(power*r.energy)
	}
	count := len(pcm.samples)/2
	delta := f64(frames)/playback.RATE-f64(count)/f64(pcm.rate)
	fmt.eprintln("reference WAV frames",count,"rate",pcm.rate,"duration delta (s)",delta,
	             "row energy-root cosine",ab/math.sqrt(aa*bb),"peak",metrics.peak,"RMS",math.sqrt(aa/f64(count*2)))
	return metrics.energy > 0 && abs(delta) <= 1/f64(pcm.rate)
}
