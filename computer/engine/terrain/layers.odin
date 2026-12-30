package terrain

import "core:math"
import "core:c/libc"
import la "core:math/linalg"

// Shape height and coverage are independent. In particular the crater bowl
// can be below the current height while it still covers the whole sample.
profile :: proc(shape: Shape, p, half: Vec2, feather: f32) -> (f32, f32) {
	if shape == .Box {
		d := la.length(la.max(la.abs(p)-half,Vec2{}))
		m := d <= 0 ? f32(1) : feather > 1e-4 && d < feather ? fade(1-d/feather) : 0
		return m, m
	}
	if shape == .Cylinder {
		d := la.length(p/half)
		if d <= 1 { return 1, 1 }
		outer := 1+feather/min(half.x,half.y)
		m := feather > 1e-4 && d < outer ? fade(1-(d-1)/(outer-1)) : f32(0)
		return m, m
	}
	if shape == .Sphere {
		n := p/(half+feather*0.25)
		r2 := n.x*n.x + n.y*n.y
		if r2 >= 1 { return 0, 0 }
		return math.sqrt(1-r2), fade(1-math.sqrt(r2))
	}
	n := p/(half+feather*0.35)
	if shape == .Ridge {
		if abs(n.x) >= 1 || abs(n.y) >= 1 { return 0,0 }
		along := fade(1-abs(n.x))
		return along*math.pow(1-abs(n.y),1.35), along*fade(1-abs(n.y))
	}
	r := la.length(n)
	if r >= 1 { return 0,0 }
	m := fade(1-r)
	if shape == .Cone { return math.pow(1-r,1.25), m }
	rim := (r-0.68)/0.19
	return (math.exp(-rim*rim)*0.45-fade((0.58-r)/0.58)*0.75)*m, m
}

apply_volume :: proc(f: ^Field, v: ^Volume, weight: f32) {
	w := max(v.weight*weight,0)
	if w < 1e-4 { return }
	lo, hi := la.min(v.lo,v.hi), la.max(v.lo,v.hi)
	center := (lo.xz+hi.xz)*0.5
	half := la.max((hi.xz-lo.xz)*0.5,Vec2{0.25,0.25})
	feather, strength := max(v.feather,0), max(v.warp,0)
	radial, ridge := clamp(v.radial_noise,0,1.5), clamp(v.ridge_sharpness,0,1)
	freq := max(v.noise_freq,0.0005)
	angle := v.yaw_deg*(math.PI/180)
	c, s := math.cos(angle), math.sin(angle)
	margin := feather+strength+max(half.x,half.y)*radial*0.45
	extent := half*abs(c)+half.yx*abs(s)+margin
	first := (center-extent-f.lo)/f.step
	last := (center+extent-f.lo)/f.step
	x0 := int(clamp(math.floor(first.x),0,f32(f.cols)))
	z0 := int(clamp(math.floor(first.y),0,f32(f.rows)))
	x1 := int(clamp(math.ceil(last.x),0,f32(f.cols-1)))
	z1 := int(clamp(math.ceil(last.y),0,f32(f.rows-1)))
	for z in z0..=z1 {
		for x in x0..=x1 {
			q := f.lo+Vec2{f32(x),f32(z)}*f.step
			offset := warp(q,max(v.warp_freq,0.0005),strength,v.seed)
			d := q+offset-center
			local := Vec2{d.x*c+d.y*s, -d.x*s+d.y*c}
			if radial > 1e-4 {
				a := libc.atan2(local.y,local.x)
				signal_p := Vec2{math.cos(a),math.sin(a)}*2.1+q*0.008
				local /= clamp(1+fbm(signal_p,v.seed+991,0,1,0.85,3)*radial*0.42,0.45,1.85)
			}
			height, mask := profile(v.shape,local,half,feather)
			if mask <= 1e-5 { continue }
			if ridge > 1e-4 {
				r := ridged(q+offset*0.5,v.seed+311,freq*0.65,5)
				height *= 1-ridge+ridge*(0.55+r*0.95)
			}
			delta := height*max(hi.y-lo.y,0.1)
			if abs(v.noise) > 1e-4 { delta += fbm(q+offset*0.35,v.seed,0,v.noise,freq,5)*mask }
			i := z*f.cols+x
			y, alpha := f.height[i], min(mask*w,1)
			switch v.op {
			case .Add: f.height[i] += delta*w
			case .Sub: f.height[i] -= delta*w
			case .Raise: f.height[i] += (max(y,lo.y+delta)-y)*alpha
			case .Min: f.height[i] += (min(y,lo.y+delta)-y)*alpha
			case .Flatten:
				f.pad[i] = max(f.pad[i],alpha)
				f.height[i] += (hi.y-y)*alpha
			}
		}
	}
}

apply_strata :: proc(f: ^Field, p: ^Strata, weight: f32) {
	step := max(p.step_height,0.5)
	sharp := clamp(p.sharpness*weight,0,1)
	if sharp <= 1e-4 { return }
	prev := f.scratch
	copy(prev,f.height)
	inv := 1/(2*la.max(f.step,Vec2{0.1,0.1}))
	for z in 1..<f.rows-1 {
		for x in 1..<f.cols-1 {
			i := z*f.cols+x
			protect := 1-clamp(f.pad[i],0,1)
			if protect <= 0.02 { continue }
			grad := Vec2{prev[i+1]-prev[i-1],prev[i+f.cols]-prev[i-f.cols]}*inv
			mask := smoothstep(p.min_slope*0.5,p.min_slope*1.8+0.05,la.length(grad))
			if mask <= 1e-4 { continue }
			offset := f32(0)
			if abs(p.noise) > 1e-4 {
				offset = fbm(f.lo+Vec2{f32(x),f32(z)}*f.step,p.seed,0,p.noise,0.025,3)
			}
			t := (prev[i]+offset)/step
			base := math.floor(t)
			target := (base+fade(math.pow(t-base,2.2)))*step-offset
			f.height[i] += (target-prev[i])*sharp*mask*protect
		}
	}
}

// Every stamp reads a snapshot. Finish the height edits before deriving
// normals, material weights and collision from the shared grid.
smooth :: proc(f: ^Field, stamp: Sculpt) {
	copy(f.scratch, f.height)
	prev := f.scratch
	strength := clamp(f64(stamp.strength), 0, 1)
	radius := max(f64(stamp.radius), 0.01)
	for z in 1..<f.rows-1 {
		for x in 1..<f.cols-1 {
			d := f.lo + Vec2{f32(x), f32(z)}*f.step - stamp.pos.xz
			if abs(f64(d.x)) >= radius || abs(f64(d.y)) >= radius { continue }
			factor := max(0, 1-libc.hypot(f64(d.x), f64(d.y))/radius)*strength
			i := z*f.cols+x
			avg := (prev[i-1]+prev[i+1]+prev[i-f.cols]+prev[i+f.cols])*0.25
			f.height[i] += (avg-prev[i])*f32(factor)
		}
	}
}
