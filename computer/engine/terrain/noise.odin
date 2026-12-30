package terrain

import "core:math"
import la "core:math/linalg"

// This lattice and octave sequence are part of the meaning of existing maps.
lattice :: proc(x, z, seed: i32) -> f32 {
	n := (i64(x)*374761393 + i64(z)*668265263 + i64(seed)*1442695041) & 0x7fffffff
	n = ((n ~ (n >> 13))*1274126177) & 0x7fffffff
	return f32(n ~ (n >> 16))/1_073_741_824 - 1
}

value_noise :: proc(p: Vec2, seed: i32, $gradient: bool) -> (value: f32, slope: Vec2) {
	cell := Vec2{math.floor(p.x), math.floor(p.y)}
	t := p-cell
	u := t*t*t*(t*(t*6-15)+10)
	// Match saturating float-to-integer conversion at large coordinates.
	x := i32(clamp(f64(cell.x), -2147483648, 2147483647))
	z := i32(clamp(f64(cell.y), -2147483648, 2147483647))
	a, b := lattice(x,z,seed), lattice(x+1,z,seed)
	c, d := lattice(x,z+1,seed), lattice(x+1,z+1,seed)
	when gradient {
		du := 30*(t*t)*(t-1)*(t-1)
		a,b,c,d = a*0.5+0.5, b*0.5+0.5, c*0.5+0.5, d*0.5+0.5
		k1, k2 := b-a, c-a
		k3 := d-(b+k2)
		return a+k1*u.x+k2*u.y+k3*u.x*u.y, du*(Vec2{k1,k2}+k3*u.yx)
	} else {
		l, r := a+(b-a)*u.x, c+(d-c)*u.x
		return l+(r-l)*u.y, {}
	}
}

fbm :: proc(p: Vec2, seed: i32, base, amplitude, frequency: f32, octaves: u32) -> f32 {
	if abs(amplitude) < 1e-6 { return base }
	amp, freq := f32(1), frequency
	total, norm := f32(0), f32(0)
	for o in 0..<octaves {
		n, _ := value_noise(p*freq, seed+i32(o)*1013, false)
		total += amp*n
		norm += amp
		amp *= 0.5
		freq *= 2
	}
	return norm > 0 ? base+(total/norm)*amplitude : base
}

mountains :: proc(p: Vec2, n: ^Noise) -> f32 {
	q, slope := p*n.frequency, Vec2{}
	total, amp, norm := f32(0), f32(0.55), f32(0)
	for i in 0..<clamp(n.octaves,1,10) {
		h, grad := value_noise(q, n.seed+i32(i)*1993, true)
		slope += grad
		total += amp*h/(1+slope.x*slope.x+slope.y*slope.y)
		norm += amp
		amp *= 0.5
		q = Vec2{0.8*q.x-0.6*q.y, 0.6*q.x+0.8*q.y}*2.02
	}
	return total/norm
}

ridged :: proc(p: Vec2, seed: i32, frequency: f32, octaves: u32) -> f32 {
	total, norm := f32(0), f32(0)
	amp, freq, weight := f32(1), frequency, f32(1)
	for o in 0..<clamp(octaves,1,12) {
		n, _ := value_noise(p*freq,seed+i32(o)*1619,false)
		ridge := (1-abs(n))*(1-abs(n))*weight
		weight = clamp(ridge*1.65,0.15,1)
		total += ridge*amp
		norm += amp
		amp *= 0.48
		freq *= 2.05
	}
	return total/norm
}

warp :: proc(p: Vec2, frequency, strength: f32, seed: i32) -> Vec2 {
	if abs(strength) < 1e-4 { return {} }
	return {fbm(p,seed+173,0,strength,frequency,3), fbm(p+Vec2{41.7,-29.3},seed+577,0,strength,frequency,3)}
}

signal :: proc(q: Vec2, n: ^Noise) -> f32 {
	p := q+warp(q,max(n.warp_freq,0.0005),n.warp,n.seed)
	switch n.mode {
	case .Fbm: return fbm(p,n.seed,0,1,n.frequency,n.octaves)
	case .Billow: return abs(fbm(p,n.seed,0,1,n.frequency,n.octaves))*2-0.5
	case .Ridged: return ridged(p,n.seed,n.frequency,n.octaves)
	case .Warped_Ridged:
		second := warp(p,n.frequency*0.55,max(n.warp*0.6,12),n.seed+409)
		return ridged(p+second,n.seed,n.frequency,n.octaves)
	case .IQ_Mountains: return mountains(p,n)
	}
	unreachable()
}

apply_noise :: proc(f: ^Field, n: ^Noise, weight: f32) {
	amp := n.amplitude*weight
	if abs(amp) < 1e-4 { return }
	for &y, i in f.height {
		protect := 1-clamp(f.pad[i],0,1)
		if protect <= 0.01 { continue }
		q := f.lo+Vec2{f32(i%f.cols), f32(i/f.cols)}*f.step
		mask := f32(1)
		if n.mask_outer > n.mask_inner+1e-3 {
			dist := la.length(q-n.mask_center)
			if abs(n.mask_noise) > 1e-4 {
				dist += fbm(q,n.seed+733,0,n.mask_noise,max(n.frequency,0.002)*0.75,3)
			}
			t := smoothstep(n.mask_inner,n.mask_outer,dist)
			mask = n.mask_invert ? t : 1-t
		}
		if mask <= 1e-4 { continue }
		value := signal(q,n)*amp
		delta := (n.offset_y+value)*mask*protect
		switch n.op {
		case .Add: y += delta
		case .Sub: y -= delta
		case .Raise: y = max(y,n.offset_y+value*mask)
		case .Min: y = min(y,n.offset_y+value*mask)
		case .Flatten: y += (n.offset_y-y)*min(1,mask*weight)
		}
	}
}
