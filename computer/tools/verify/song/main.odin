package main

import "core:fmt"
import "core:math"
import "core:os"
import "core:slice"
import "source:core/assets"
import "source:hosts/native/odin/processors"
import "computer:audio"
import "computer:pins"
import "shared:chip"
import "shared:composition"

DECK :: 0
SCOPE :: 1
SPEAKERS :: 2
DURATION :: 32*48000

Rack :: struct {
	c: chip.Chip,
	pool: processors.Pool,
	nodes: [3]chip.Node,
	pcm: []f32,
	at: int,
}

read :: proc(path: string) -> []byte {
	data,err := os.read_entire_file(path,context.allocator)
	assert(err == nil,path)
	return data
}

controls :: proc(enabled: bool, reset: u8 = 0) -> [5]u32 {
	c := audio.Controls{enabled=enabled,knobs={100,100,0}}
	c.pattern[0] = reset
	words: [5]u32
	for &word,i in words { word = audio.instruction(c,u32(i)) }
	return words
}

cable :: proc(src,dst: u32) -> chip.Cable {
	send,receive := pins.send(0),pins.input("audio:in",0)
	assert(pins.matches(pins.AUDIO_OUT,"audio:in",send,receive))
	assert(pins.kind(send,receive) == .Audio)
	assert(!pins.matches(pins.AUDIO_OUT,"image:in",send,pins.input("image:in",0)))
	return {src,send/16,dst,receive/16}
}

publish :: proc(r: ^Rack, links: []chip.Cable) -> bool {
	return chip.bake(&r.c,r.nodes[:],links,processors.loader(&r.pool))
}

cursor :: proc(r: ^Rack) -> u32 {
	data: [1]u32
	assert(chip.monitor(&r.c,DECK,r.nodes[DECK].epoch,data[:]) == 1)
	return data[0]
}

// Measure the last 128 stereo frames, past the chip's transition ramp.
pull :: proc(r: ^Rack, frames: int) -> [2]f32 {
	dst := r.pcm[r.at:][:2*frames]
	chip.render(&r.c,dst)
	r.at += len(dst)
	peak: [2]f32
	for v,i in dst[len(dst)-256:] { peak[i%2] = max(peak[i%2],abs(v)) }
	return peak
}

scope_signal :: proc(r: ^Rack) -> bool {
	trace: [129]u32
	assert(chip.monitor(&r.c,SCOPE,1,trace[:]) == len(trace))
	for word in trace[1:] { if word != 0 { return true } }
	return false
}

run :: proc(pcm: []f32, linked: bool, data: []byte, sampled := false, replay := false) -> int {
	r := Rack{pcm=pcm}
	for name,i in ([3]string{"sequencer" if sampled else "song","oscilloscope","speakers"}) {
		code := read(fmt.tprintf("carts/%s/dsp.wasm",name))
		m,err := assets.scan(code,.Compile)
		assert(err == "" && m.imports == 0 && m.data_at == 0 && processors.available(code))
		port := u32(i)
		r.pool.sources[port] = {1,m.maximum if m.max_present else 65536,code}
		r.pool.native[port] = linked
		r.nodes[i] = {port=port,key=port,epoch=1,sink=u32(i == SPEAKERS),words=controls(i != DECK)}
	}
	defer { for _,source in r.pool.sources { delete(source.code) } }
	defer processors.destroy(&r.pool)
	defer chip.destroy(&r.c)
	source := slice.clone(data)
	defer delete(source)
	r.pool.assets[DECK] = source
	chain := []chip.Cable{cable(DECK,SCOPE),cable(SCOPE,SPEAKERS)}
	if sampled {
		chain[0].output = 3
		r.nodes[DECK].words = {audio.CHECKPOINT_ASSET|256,0,1,0,0}
		assert(publish(&r,chain))
		for &v in source { v = 0 }
		if replay {
			// Different pull boundaries must agree even across tick transitions.
			for r.at < 2*131072 {
				frames := min(131072-r.at/2,511 if linked else 128)
				chip.render(&r.c,r.pcm[r.at:][:2*frames])
				r.at += 2*frames
			}
			assert(cursor(&r)>1 && scope_signal(&r))
		} else {
			left := pull(&r,6500)
			assert(left.x > left.y && left.y > 0 && cursor(&r) == 2 && scope_signal(&r))
			right := pull(&r,24512-6500)
			assert(right.y > right.x && right.x > 0 && cursor(&r) == 5)
		}
		for step in r.c.active.steps {
			v := (^processors.Processor)(step.state.instance)
			assert((v.linked != nil) == linked)
		}
		return r.at
	}
	assert(publish(&r,chain))
	// Both the sandbox and the linked instance must own the admitted bytes.
	for &b in source { b = 0 }
	assert(pull(&r,512) == [2]f32{} && cursor(&r) == 0)
	for step in r.c.active.steps {
		v := (^processors.Processor)(step.state.instance)
		assert((v.linked != nil) == linked,"unexpected execution fallback")
	}

	r.nodes[DECK].words = controls(true)
	assert(publish(&r,chain))
	left := pull(&r,6500)
	assert(left.x > left.y && left.y > 0 && scope_signal(&r) && cursor(&r) == 1)
	r.nodes[DECK].words = controls(false)
	assert(publish(&r,chain))
	assert(pull(&r,1024) == [2]f32{} && !scope_signal(&r) && cursor(&r) == 1)
	r.nodes[DECK].words = controls(true)
	assert(publish(&r,chain))
	assert(pull(&r,5500) == left && cursor(&r) == 2)

	// A new lease forces a replacement attempt, not an in-place control edit.
	// Missing data and a corrupt section must leave the old schedule intact.
	active := r.c.active
	prior := chip.lookup(active,DECK).state
	candidate := r.pool.sources[DECK]
	candidate.epoch = 2
	r.pool.sources[DECK] = candidate
	r.nodes[DECK].epoch = 2
	copy(source,data)
	source[68],source[69],source[70],source[71] = 255,255,255,255
	for bad in ([2][]byte{nil,source}) {
		r.pool.assets[DECK] = bad
		assert(!publish(&r,chain))
		assert(r.c.latest == active && r.c.pending == nil && chip.lookup(r.c.active,DECK).state == prior)
		assert(pull(&r,512) == left && scope_signal(&r))
	}
	r.nodes[DECK].epoch = 1
	candidate.epoch = 1
	r.pool.sources[DECK] = candidate
	r.pool.assets[DECK] = data
	assert(!publish(&r,{{DECK,1,SCOPE,0}}),"invalid output accepted")
	assert(publish(&r,{cable(DECK,SPEAKERS)}))
	assert(pull(&r,1024) == left && !scope_signal(&r))
	assert(publish(&r,chain[:1]))
	assert(pull(&r,1024) == [2]f32{} && scope_signal(&r))
	assert(publish(&r,chain))
	right := pull(&r,24512-(12000+2*512+2*1024))
	assert(right.y > right.x && right.x > 0 && cursor(&r) == 4 && scope_signal(&r))
	assert(chip.lookup(r.c.active,DECK).state == prior)

	r.nodes[DECK].words = controls(false,1)
	assert(publish(&r,chain))
	assert(pull(&r,512) == [2]f32{} && cursor(&r) == 0)
	r.nodes[DECK].words = controls(true,1)
	assert(publish(&r,chain))
	assert(pull(&r,512) == left)
	assert(pull(&r,DURATION-512-128) == [2]f32{} && cursor(&r) == 31<<16|7)
	assert(pull(&r,640) == left && cursor(&r) == 0)

	// Publish a valid half-gain asset. Restore the caller's buffer before
	// pulling and ensure the old lease can no longer query the new monitor.
	candidate.epoch = 2
	r.pool.sources[DECK] = candidate
	r.nodes[DECK].epoch = 2
	copy(source,data)
	source[14],source[15] = 128,0
	r.pool.assets[DECK] = source
	assert(publish(&r,chain))
	copy(source,data)
	assert(pull(&r,1024) == left*0.5 && chip.lookup(r.c.active,DECK).state != prior)
	assert(chip.monitor(&r.c,DECK,1,nil) == 0 && cursor(&r) == 0)
	assert(r.c.frames == u64(r.at/2))
	fmt.println("linked" if linked else "Wasmtime","frames",r.c.frames,"left",left,"right",right,
	            "pause, resume, two rejected swaps, rewire, stop, restart, loop, half gain passed")
	return r.at
}

main :: proc() {

	data := read("shared/song/fixture.fsng")
	defer delete(data)
	a := make([]f32,2*(DURATION+32000))
	defer delete(a)
	b := make([]f32,len(a))
	defer delete(b)
	n := run(a,true,data)
	assert(run(b,false,data) == n)
	delta := f32(0)
	for x,i in a[:n] {
		diff := abs(x-b[i])
		assert(!math.is_nan(diff) && !math.is_inf(diff))
		delta = max(delta,diff)
	}
	fmt.println("compared stereo channel samples",n,"maximum absolute difference",delta)
	assert(delta < 0.00001)
	asset := make([]byte,72+len(data))
	defer delete(asset)
	copy(asset,"FGS1")
	copy(asset[72:],data)
	count := run(a,true,asset,true)
	assert(run(b,false,asset,true) == count)
	for x,i in a[:count] { assert(abs(x-b[i]) < 0.00001) }
	fmt.println("Pattern sampled output matched linked and Wasmtime across",count/2,"frames")
	for path in os.args[1:] {
		bytes := read(path)
		defer delete(bytes)
		// The editor expands packed XM cells before publishing the shared score.
		size := len(bytes)
		xm := composition.is_xm(bytes)
		if xm {
			_, size = composition.scan(bytes)
			assert(size > 0)
		}
		payload := make([]byte,72+size)
		defer delete(payload)
		copy(payload,"FGS1")
		if xm {
			_, written := composition.scan(bytes,payload[72:])
			assert(written == size)
		} else {
			copy(payload[72:],bytes)
		}
		used := run(a,true,payload,true,true)
		assert(run(b,false,payload,true,true) == used)
		peak,err := f32(0),f32(0)
		for x,i in a[:used] {
			diff := abs(x-b[i])
			assert(!math.is_nan(diff) && !math.is_inf(diff))
			peak,err = max(peak,abs(x)),max(err,diff)
		}
		fmt.println(path,"frames",used/2,"peak",peak,"maximum native/Wasmtime difference",err)
		assert(peak>0 && err<0.00001)
	}
}
