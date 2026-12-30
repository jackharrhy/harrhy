package playback

import "core:math"

@(private)
Processor :: struct {
	bus: int,
	device: Device,
	params: [6]f32,
	line: []Stereo,
	state: struct { pos, filled: int, phase, aux, peak: f32, low, held: Stereo },
}

@(private)
delay_frames :: proc(d: []byte) -> int {
	if d[1] == u8(Device.Wow) { return 2048 }
	if d[1] == u8(Device.Crumble) { return max(1,read16(d,4)*48) }
	return 0
}

@(private)
init_processors :: proc(p: ^Player) {
	free_line := p.delay
	for &fx,i in p.processors {
		d := at(p.im.t[.DSP],i)
		if d[2] == 0 || d[1] == 0 { continue }
		fx.device, fx.bus = Device(d[1]),int(d[0])
		for &value,j in fx.params { value = f32(read16(d,4+2*j))/65535 }
		n := delay_frames(d)
		fx.line,free_line = free_line[:n],free_line[n:]
		#partial switch fx.device {
		case .Wow:
			for &v,j in fx.params[:4] { v = f32(read16(d,4+2*j))/100 }
		case .Lofi: fx.params[0] = math.pow(f32(2),clamp(f32(read16(d,4))/100,1,16)-1)
		case .Maximizer:
			fx.params[0] = gain(d,4)
			fx.params[2] = 1/f32(48*max(1,read16(d,10)))
		}
	}
}

// Deterministic stereo approximations of the board presets. No plugin code
// or state is loaded. Every lane retains its own filter and delay history.
@(private)
insert :: proc(fx: ^Processor, x: Stereo) -> Stereo {
	v := fx.params
	s := &fx.state
	switch fx.device {
	case .None: return x
	case .Wow,.Crumble:
		n := len(fx.line)
		back := n
		if fx.device == .Wow {
			t := v[1]*(1+math.sin(s.phase))+v[3]*(1+math.sin(s.aux))
			s.phase += v[0]*(2*math.PI/RATE)
			s.aux += v[2]*(2*math.PI/RATE)
			back = clamp(int(t*48),1,n)
		}
		delayed: Stereo
		if back <= s.filled { delayed = fx.line[(s.pos+n-back)%n] }
		next := x
		if fx.device == .Crumble {
			s.low += (delayed-s.low)*v[3]
			next += s.low*min(v[1],0.99)
		}
		fx.line[s.pos] = next
		s.pos, s.filled = (s.pos+1)%n,min(n,s.filled+1)
		if fx.device == .Wow { return delayed }
		return x+(s.low-x)*v[2]
	case .Distortion:
		y := x*(1+v[1]*20)
		for &a in y { a /= 1+abs(a) }
		s.low += (y-s.low)*v[2]
		return s.low*v[3]+x*v[4]
	case .Sinefold:
		y := x*(1+8*v[0]+4*v[1])
		for &a in y { a = math.sin(a) }
		return x+(y-x)*v[2]
	case .Lofi:
		s.phase += max(0.001,v[1])
		if s.phase >= 1 {
			s.phase -= 1
			for &a,j in s.held { a = math.round(x[j]*v[0])/v[0] }
		}
		return s.held*v[2]+x*v[3]
	case .Filter:
		s.low += (x-s.low)*v[0]
		return s.low
	case .Maximizer:
		y := x*v[0]
		s.peak = max(s.peak*(1-v[2]),abs(y.x),abs(y.y))
		if s.peak > v[1] { y *= v[1]/s.peak }
		return y
	}
	unreachable()
}

@(private)
process_buses :: proc(p: ^Player) -> Stereo {
	for &fx in p.processors {
		if fx.bus != 255 { p.buses[fx.bus] = insert(&fx,p.buses[fx.bus]) }
	}
	out: Stereo
	for bus in p.buses { out += bus }
	out *= p.im.master
	for &fx in p.processors {
		if fx.bus == 255 { out = insert(&fx,out) }
	}
	return out
}
