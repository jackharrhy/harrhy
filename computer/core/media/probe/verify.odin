package main

import "core:fmt"
import "core:math"
import "core:os"
import "core:strings"
import ".."
import "../wave"
import playback "../../../shared/song"

Row :: struct { frame: u64, order, row: int, energy: f64 }
Metrics :: struct { peak: f32, rails: int, energy: f64 }

measure :: proc(m: ^Metrics, x: playback.Stereo) -> f64 {
	power := f64(0)
	for a in x {
		m.peak = max(m.peak,abs(a))
		if abs(a) >= 1 { m.rails += 1 }
		power += f64(a)*f64(a)
	}
	m.energy += power
	return power
}

// Pull both banks through the production API. Only aggregate diagnostics leave
// the process. Event positions and output samples stay in temporary memory.
verify :: proc(path, lib: string) -> bool {
	src,err := os.read_entire_file(path,context.allocator)
	if err != nil { fmt.eprintln(err); return false }
	ext := strings.to_lower(os.ext(path))
	if ext != ".xm" && ext != ".xrns" { return false }
	players: [2]playback.Graph
	metrics: [2]Metrics
	banks: [2]int
	defer { for &p in players { playback.destroy(&p) } }
	for mode,i in ([2]wave.Mode{.Pcm16,.Auto}) {
		asset := media.pack(src,ext[1:],"",mode)
		if asset.err != "" { fmt.eprintln(asset.err); return false }
		if i == 0 { for msg in asset.stats.warnings { fmt.eprintln("warning",msg) } }
		fmt.eprintln(mode,"bytes",len(asset.data),"codecs",asset.stats.codecs)
		banks[i] = asset.stats.wavebank
		p := &players[i]
		if issue := playback.prepare(p,asset.data); issue != "" { fmt.eprintln(issue); return false }
		p.trace = make([]playback.Event,1024)
		playback.play(p)
	}
	rows: [dynamic]Row
	noise := f64(0)
	block: [2][128]playback.Stereo
	a,b := &players[0],&players[1]
	for a.playing {
		if a.frame >= 3600*playback.RATE { fmt.eprintln("probe stopped after one hour"); return false }
		first := a.frame
		for &p,i in players {
			p.written = 0
			playback.render(&p,block[i][:])
			if p.written == len(p.trace) { fmt.eprintln("trace capacity reached"); return false }
		}
		if a.frame != b.frame || a.written != b.written || a.playing != b.playing { return false }
		k := 0
		for j in 0..<int(a.frame-first) {
			for k < a.written && a.trace[k].frame <= first+u64(j) {
				e := a.trace[k]
				if e != b.trace[k] { fmt.eprintln("bank event mismatch"); return false }
				if e.kind == .Row { append(&rows,Row{e.frame,e.order,e.row,0}) }
				k += 1
			}
			rows[len(rows)-1].energy += measure(&metrics[0],block[0][j])
			measure(&metrics[1],block[1][j])
			for y in block[0][j]-block[1][j] { noise += f64(y)*f64(y) }
		}
	}
	fmt.eprintln("transport",a.stats)
	if noise == 0 { fmt.eprintln("compact PCM identical") }
	else if metrics[0].energy > 0 { fmt.eprintln("compact SNR dB",10*math.log10(metrics[0].energy/noise)) }
	fmt.println("source,bank,bytes,frames,seconds,rows,ticks,voices_started,voice_drops,peak,full_scale_samples,rms")
	for m,i in metrics {
		// Some XM diagnostics deliberately schedule every note outside the row.
		if m.energy == 0 && (ext != ".xm" || lib == "" || noise != 0) { return false }
		if math.is_nan(m.energy) || math.is_inf(m.energy) || players[i].stats.dropped != 0 { return false }
		fmt.printf("%s,%s,%d,%d,%.8f,%d,%d,%d,%d,%.8f,%d,%.8f\n",ext[1:],"pcm16" if i == 0 else "compact",
		           banks[i],a.frame,f64(a.frame)/playback.RATE,a.stats.rows,a.stats.ticks,a.stats.notes,a.stats.dropped,
		           m.peak,m.rails,math.sqrt(m.energy/f64(2*a.frame)))
	}
	if lib != "" && ext == ".xm" { return reference(lib,src,rows[:],a.frame,a) }
	if lib != "" && ext == ".xrns" { return reference_wav(lib,rows[:],a.frame) }
	fmt.eprintln("No independent render supplied")
	return true
}
