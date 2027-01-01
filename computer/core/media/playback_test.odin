package media

import le "core:encoding/endian"
import "core:math"
import "core:mem"
import "core:slice"
import "core:strings"
import "core:testing"
import "song"
import player "../../shared/song"

@(private)
impulse :: proc() -> song.Song {
	ins := song.instrument("pulse")
	ins.samples = {{pcm={16384,0,0,0}, rate=48000, loop=.Forward, end=4, high=119, base=48, gain=256, pan=-32767}}
	pat := song.Pattern{rows=4,cells={
		{instrument=1},
		{row=1,note=49,effect=.Delay,param=1,present=1},
		{row=2,note=song.NOTE_OFF,effect=.Speed,param=100,present=1},
		{row=3,note=61,effect=.Cut,param=1,present=1},
	}}
	ins.samples[0].pcm = slice.clone(ins.samples[0].pcm)
	ins.samples = slice.clone(ins.samples)
	pat.cells = slice.clone(pat.cells)
	return {bpm=12500,lpb=4,tpl=2,tracks=1,buses=1,gain=256,orders=make([]song.Order,1),
	        patterns=slice.clone([]song.Pattern{pat}),instruments=slice.clone([]song.Instrument{ins})}
}

@(test)
impulse_transport :: proc(t: ^testing.T) {
	context.allocator = context.temp_allocator
	for xm in 0..<2 {
		project := impulse()
		project.flags = u16(xm)
		asset := song.pack(&project,.Pcm16)
		p: player.Graph
		testing.expect(t,player.prepare(&p,asset.data) == "")
		defer player.destroy(&p)
		p.trace = make([]player.Event,16)
		// XM has 960 frames per tick at 125 BPM, Renoise has
		// 2,880 at 4 LPB and 2 TPL. The tempo then drops to 100.
		first,second := 2880,3600
		if xm != 0 { first,second = 960,1200 }
		end := 4*first+4*second
		expected := make([]player.Stereo,end+3)
		for i := first*3; i < first*4; i += 4 { expected[i].x = 0.5 }
		for i := first*4+second*2; i < first*4+second*3; i += 2 { expected[i].x = 0.5 }
		dst := make([]player.Stereo,len(expected))
		for quantum in ([4]int{1,97,128,len(expected)}) {
			player.play(&p)
			{
				context.allocator, context.temp_allocator = mem.panic_allocator(),mem.panic_allocator()
				player.render(&p,nil)
				for i := 0; i < len(dst); {
					n := min(len(dst)-i,quantum)
					player.render(&p,dst[i:i+n])
					i += n
				}
			}
			testing.expect(t,slice.equal(dst,expected))
			testing.expect(t,p.frame == u64(end) && !p.playing && p.written == 9)
			testing.expect(t,p.trace[2].kind == .Note && p.trace[2].frame == u64(3*first))
			testing.expect(t,p.trace[4].kind == .Off && p.trace[4].frame == u64(4*first))
			testing.expect(t,p.trace[7].kind == .Cut && p.trace[7].frame == u64(4*first+3*second))
		}
		player.play(&p)
		i := 0
		for i < len(dst) {
			n := min(len(dst)-i,(i*17+13)%129+1)
			player.render(&p,dst[i:i+n])
			i += n
			if i < end {
				player.pause(&p)
				muted := [1]player.Stereo{{1,1}}
				player.render(&p,muted[:])
				testing.expect(t,muted[0] == player.Stereo{} && p.frame == u64(i))
				player.play(&p)
			}
		}
		testing.expect(t,slice.equal(dst,expected))
		player.stop(&p)
		testing.expect(t,!p.playing && p.frame == 0 && p.row == 0)
		testing.expect(t,!player.seek(&p,0,4) && !player.seek(&p,-1,0) && player.seek(&p,0,2))
		player.play(&p)
		player.render(&p,dst[:1])
		testing.expect(t,p.row == 2 && p.frame == 1 && dst[0] == player.Stereo{})
	}
}

@(test)
fractional_line_clock_and_flow :: proc(t: ^testing.T) {
	context.allocator = context.temp_allocator
	project := impulse()
	project.bpm,project.tpl = 13700,7
	project.patterns = {
		{rows=2,cells={{effect=.Pattern_Loop,present=1},{row=1,effect=.Pattern_Loop,param=2,present=1}}},
		{rows=3,cells={{effect=.Jump,param=3,present=1}}},
		{rows=99},
		{rows=1,cells={{note=49,instrument=1,volume=.Retrig,level=2}}},
	}
	project.orders = {{},{pattern=1},{pattern=2},{pattern=3}}
	p: player.Graph
	testing.expect(t,player.prepare(&p,song.pack(&project,.Pcm16).data) == "")
	defer player.destroy(&p)
	p.looping = true
	player.play(&p)
	end := int(math.round(8.0*48000*60/(137*4)))
	dst := make([]player.Stereo,end+1)
	player.render(&p,dst)
	testing.expect(t,p.stats.cycles == 1 && p.playing && p.row == 0 && p.order == 0 && p.stats.rows == 9)
	testing.expect(t,p.stats.retriggers == 3 && p.stats.notes == 1 && p.stats.ticks == 57)
}

@(test)
zones_envelope_and_stereo :: proc(t: ^testing.T) {
	context.allocator = context.temp_allocator
	project := impulse()
	project.tpl = 6
	project.patterns = {{rows=4,cells={{note=49,instrument=1},{row=2,note=song.NOTE_OFF}}}}
	ins := &project.instruments[0]
	ins.mod,ins.sustain,ins.fade = {.Envelope,.Sustain},1,0
	ins.envelope = {{0,65535},{1,32768},{3,0}}
	left := ins.samples[0]
	left.rate,left.loop,left.high = 24000,.Ping_Pong,48
	right := left
	right.pan,right.gain = 32767,128
	unmatched := left
	unmatched.low,unmatched.high = 49,119
	ins.samples = {left,right,unmatched}
	project.gains = {128}
	asset := song.pack(&project,.Pcm16)
	p: player.Graph
	testing.expect(t,asset.stats.unique == 1 && player.prepare(&p,asset.data) == "")
	defer player.destroy(&p)
	dst := make([]player.Stereo,16*960)
	player.play(&p)
	player.render(&p,dst)
	testing.expect(t,p.stats.notes == 2 && p.stats.peak_voices == 2)
	testing.expect(t,dst[0] == player.Stereo{0.25,0.125} && dst[1].x == 0.125 && dst[2].x == 0)
	testing.expect(t,dst[14].x == dst[0].x && dst[16].x == dst[0].x)
	testing.expect(t,dst[960].x == dst[2880].x && dst[12*960].x == dst[960].x)
	testing.expect(t,dst[13*960].x == dst[960].x/2 && dst[14*960].x == 0)
}

@(test)
failed_swap_preserves_current_cursor :: proc(t: ^testing.T) {
	context.allocator = context.temp_allocator
	project := impulse()
	project.presets = {{bus=0,device=.Filter}}
	project.gains = {256}
	data := song.pack(&project,.Pcm16).data
	p: player.Graph
	testing.expect(t,player.prepare(&p,data) == "")
	defer player.destroy(&p)
	dst: [19]player.Stereo
	player.play(&p)
	player.render(&p,dst[:])
	for i in 0..<len(data) { testing.expect(t,player.prepare(&p,data[:i]) != "") }
	o,pat,c,ins,s,d := int(song.u32_at(data,36)),int(song.u32_at(data,44)),int(song.u32_at(data,52)),
	                    int(song.u32_at(data,60)),int(song.u32_at(data,68)),int(song.u32_at(data,84))
	cases := []struct { at: int, value: u8, section: string }{
		{4,2,"FBS1"},{10,0,"FBS1"},{13,0,"FBS1"},{92,1,"FBS1"},
		{o,1,"ORD"},{o+4,2,"ORD"},{pat,0,"PAT"},{pat+8,255,"PAT"},
		{c,5,"CEL"},{c+2,1,"CEL"},{c+3,12,"CEL"},{c+4,123,"CEL"},{c+5,2,"CEL"},{c+8,255,"CEL"},
		{ins+16,2,"INS"},{ins+18,1,"INS"},{ins+19,0x20,"INS"},{ins+21,5,"INS"},
		{s+4,9,"SMP"},{s+16,5,"SMP"},{s+24,3,"SMP"},{s+25,3,"SMP"},{s+26,120,"SMP"},
		{s+28,120,"SMP"},{s+36,1,"SMP"},{d,1,"DSP"},{d+1,8,"DSP"},
	}
	for x in cases {
		bad := slice.clone(data)
		bad[x.at] = x.value
		err := player.prepare(&p,bad)
		testing.expect(t,strings.contains(err,x.section),err)
	}
	for x in ([6]int{36,92,pat+4,s,s+8,s+20}) {
		bad := slice.clone(data)
		le.put_u32(bad[x:],.Little,0xffff_ffff)
		testing.expect(t,player.prepare(&p,bad) != "")
	}
	testing.expect(t,p.playing && p.frame == len(dst))
	player.render(&p,dst[:])
	testing.expect(t,p.frame == 2*len(dst))
}

@(test)
xm_loop_and_source_warnings :: proc(t: ^testing.T) {
	context.allocator = context.temp_allocator
	// A two-row E60/E62 loop on the first track, with unsupported effects
	// on the second. Report the latter before the source cells are dropped.
	xm: [336+9+20+29]byte
	copy(xm[:],"Extended Module: ")
	le.put_u32(xm[60:],.Little,276)
	xm[64], xm[68], xm[70], xm[72], xm[74], xm[76], xm[78] = 1,2,1,1,1,1,180
	xm[336],xm[341],xm[343] = 9,2,20
	xm[348],xm[349],xm[358],xm[359] = 14,0x60,14,0x62
	xm[353],xm[363],xm[365] = 30,30,29
	asset := pack(xm[:],"xm","loop",.Pcm16)
	testing.expect(t,asset.err == "" && len(asset.stats.warnings) == 1)
	if asset.err != "" { return }
	p: player.Graph
	testing.expect(t,player.prepare(&p,asset.data) == "")
	defer player.destroy(&p)
	player.play(&p)
	player.render(&p,make([]player.Stereo,4000))
	testing.expect(t,p.stats.rows == 6 && p.frame == 6*666 && !p.playing)
}

@(test)
columns_share_a_pre_mute_scope :: proc(t: ^testing.T) {
	context.allocator = context.temp_allocator
	s := impulse()
	s.patterns[0] = {rows=1,cells={{note=49,instrument=1},{column=1,note=49,instrument=1}}}
	bank := song.pack(&s,.Pcm16)
	p: player.Graph
	testing.expect(t,player.prepare(&p,bank.data) == "")
	defer player.destroy(&p)
	taps: player.Scopes
	live := player.Live{muted=1}
	player.attach_scopes(&live,&taps)
	p.live = &live
	player.play(&p)
	out: [player.SCOPE_FRAMES]player.Stereo
	player.render(&p,out[:127])
	player.render(&p,out[127:])
	player.acquire_scopes(&taps)
	testing.expect(t,out[0] == {} && taps.pages[taps.reader][0][0] == 0.5)
	live.muted = 0
	player.render(&p,out[:])
	testing.expect(t,out[0].x == 1 && out[1].x == 0)
}

@(test)
held_rows_and_delayed_notes :: proc(t: ^testing.T) {
	context.allocator = context.temp_allocator
	s := impulse()
	s.flags,s.tracks = 1,3
	fx,value,present := song.tracker_effect(14,0xe2)
	s.patterns[0] = {rows=2,cells={
		{note=49,instrument=1,effect=fx,param=value,present=present},
		{track=1,note=49,instrument=1,effect=.Delay,param=1,present=1},
		{track=2,note=49,instrument=1,effect=.Delay,param=2,present=1},
	}}
	bank := song.pack(&s,.Pcm16)
	p: player.Graph
	testing.expect(t,player.prepare(&p,bank.data) == "")
	defer player.destroy(&p)
	p.trace = make([]player.Event,16)
	output := make([]player.Stereo,8*960)
	for quantum in ([3]int{1,73,128}) {
		player.play(&p)
		for i := 0; i < len(output); i += quantum {
			player.render(&p,output[i:min(len(output),i+quantum)])
		}
		testing.expect(t,p.ended && p.stats.rows == 2 && p.stats.ticks == 8 && p.stats.notes == 4)
		// ED1 repeats on each pass. ED2 is outside speed 2, even with EE2.
		for tick,i in ([4]int{0,1,3,5}) {
			testing.expect(t,p.trace[i+1].kind == .Note && p.trace[i+1].frame == u64(tick*960))
		}
		testing.expect(t,p.trace[5].kind == .Row && p.trace[5].frame == 6*960)
	}
	player.play(&p)
	player.render(&p,output[:2*960])
	testing.expect(t,p.held && player.seek(&p,0,1))
	player.render(&p,output[:2*960])
	testing.expect(t,p.ended && p.stats.rows == 1 && p.used == 0)
}

@(test)
single_tick_retrigger :: proc(t: ^testing.T) {
	context.allocator = context.temp_allocator
	s := impulse()
	s.flags = 1
	s.instruments[0].samples[0].loop = .Off
	fx,value,present := song.tracker_effect(14,0x90)
	s.patterns[0] = {rows=2,cells={
		{note=49,instrument=1},
		{row=1,effect=fx,param=value,present=present},
	}}
	bank := song.pack(&s,.Pcm16)
	p: player.Graph
	testing.expect(t,player.prepare(&p,bank.data) == "")
	defer player.destroy(&p)
	player.play(&p)
	out := make([]player.Stereo,4*960)
	player.render(&p,out)
	testing.expect(t,p.stats.retriggers == 1 && out[0].x > 0 && out[2*960] == out[0] && out[3*960].x == 0)
}

@(test)
malformed_alias_and_envelope :: proc(t: ^testing.T) {
	context.allocator = context.temp_allocator
	s := impulse()
	ins := &s.instruments[0]
	ins.mod,ins.sustain,ins.envelope = {.Envelope,.Sustain},1,{{0,65535},{4,0}}
	ins.samples = {ins.samples[0],ins.samples[0]}
	data := song.pack(&s,.Pcm16).data
	smp := int(song.u32_at(data,68))+song.STRIDES[.Samples]
	env := int(song.u32_at(data,76))
	testing.expect(t,player.validate(data) == "")
	// The second descriptor claims a shorter slice of the same bytes.
	bad := slice.clone(data)
	bad[smp+4],bad[smp+8],bad[smp+16] = 6,3,3
	testing.expect(t,strings.contains(player.validate(bad),"SMP"))
	data[env+4] = 0
	testing.expect(t,strings.contains(player.validate(data),"ENV"))
}
