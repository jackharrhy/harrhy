package xrns

import "core:testing"
import "../song"

@(test)
stereo_slices :: proc(t: ^testing.T) {
	context.allocator = context.temp_allocator
	doc,ok := root(transmute([]byte)string(`<Samples>
		<Sample><SliceMarkers>
			<SliceMarker><SamplePosition>1</SamplePosition></SliceMarker>
			<SliceMarker><SamplePosition>4</SamplePosition></SliceMarker>
		</SliceMarkers></Sample>
		<Sample><IsAlias>true</IsAlias><LoopMode>PingPong</LoopMode><LoopStart>1</LoopStart><LoopEnd>3</LoopEnd></Sample>
		<Sample><IsAlias>true</IsAlias></Sample>
	</Samples>`))
	testing.expect(t,ok)
	defs := nodes(doc,"Sample")
	rack: Rack
	samples := []song.Sample{{pcm={1,2,3,4,5,6},rate=22050},{loop=.Ping_Pong,start=1,end=3,base=37},{base=38}}
	right := [][]i16{{-1,-2,-3,-4,-5,-6},nil,nil}
	testing.expect(t,resolve_slices(defs,samples,right) == "")
	testing.expect(t,samples[1].rate == 22050 && samples[1].base == 37 && samples[1].start == 1 && samples[1].end == 3)
	testing.expect(t,len(samples[1].pcm) == 3 && samples[1].pcm[0] == 2 && samples[2].pcm[1] == 6)
	ins := song.Instrument{samples=samples}
	testing.expect(t,stereo_layers(&ins,right,&rack) == "")
	testing.expect(t,len(ins.samples) == 6 && ins.samples[4].pcm[2] == -4 && ins.samples[5].pcm[0] == -5)
	testing.expect(t,ins.samples[4].bus == ins.samples[5].bus && ins.samples[1].pan == -32767)
	testing.expect(t,resolve_slices(defs,[]song.Sample{{pcm={1,2}},{},{}},right) != "")
	testing.expect(t,resolve_slices(defs[1:],make([]song.Sample,2),right) != "")
}
