package terrain

import "core:math"
import la "core:math/linalg"

erode :: proc(f: ^Field, cfg: ^Erosion, weight: f32, seed: i32) {
	if cfg.droplets > 0 && f.cols >= 4 && f.rows >= 4 { hydraulic(f,cfg,weight,seed) }
	if cfg.thermal_iters > 0 && f.cols >= 3 && f.rows >= 3 { thermal(f,cfg,weight) }
	if cfg.terrace_steps >= 2 { terrace(f,cfg,weight) }
}

random_sample :: proc(state: ^u64) -> f32 {
	state^ = state^*6364136223846793005 + 1442695040888963407
	return f32(state^ >> 40) / (1<<24)
}

surface :: proc(f: ^Field, q: Vec2) -> (y: f32, grad: Vec2, index: int, frac: Vec2) {
	x, z := int(q.x), int(q.y)
	i := z*f.cols+x
	u, v := q.x-f32(x), q.y-f32(z)
	a,b,c,d := f.height[i], f.height[i+1], f.height[i+f.cols], f.height[i+f.cols+1]
	y = a*(1-u)*(1-v)+b*u*(1-v)+c*(1-u)*v+d*u*v
	grad = {(b-a)*(1-v)+(d-c)*v, (c-a)*(1-u)+(d-b)*u}
	return y, grad, i, {u,v}
}

hydraulic :: proc(f: ^Field, cfg: ^Erosion, weight: f32, seed: i32) {
	rng := u64(i64(seed))
	random_sample(&rng)
	inertia := clamp(cfg.inertia,0,0.95)
	erode_speed := clamp(cfg.erosion_strength*weight,0.01,2)
	deposit_speed := clamp(cfg.deposition*weight,0.01,2)
	evap := clamp(cfg.evaporation,0.001,0.5)
	cell := (f.step.x+f.step.y)*0.5
	size := Vec2{f32(f.cols-3),f32(f.rows-3)}
	for _ in 0..<min(cfg.droplets,180_000) {
		x, z := random_sample(&rng), random_sample(&rng)
		q := 1+Vec2{x,z}*size
		dir := Vec2{}
		speed, water, sediment := f32(1), f32(1), f32(0)
		for _ in 0..<clamp(cfg.max_steps,4,128) {
			if q.x >= size.x+1 || q.y >= size.y+1 { break }
			before, grad, i, frac := surface(f,q)
			dir = dir*inertia-grad*(1-inertia)
			distance := la.length(dir)
			if distance < 1e-5 {
				angle := random_sample(&rng)*(2*math.PI)
				dir = {math.cos(angle),math.sin(angle)}
			} else {
				dir /= distance
			}
			q += dir
			if !(q.x >= 1 && q.y >= 1 && q.x < size.x+1 && q.y < size.y+1) { break }
			after, _, _, _ := surface(f,q)
			delta := after-before
			capacity := max(-delta,0.01)*speed*water*4
			protect := 1-clamp(f.pad[i],0,1)
			if protect > 0.02 {
				u, v := frac.x, frac.y
				indices := [4]int{i,i+1,i+f.cols,i+f.cols+1}
				factors := [4]f32{(1-u)*(1-v),u*(1-v),(1-u)*v,u*v}
				change: f32
				if delta > 0 {
					change = min(delta,sediment)*protect
				} else if sediment > capacity {
					change = (sediment-capacity)*deposit_speed*protect
				} else {
					change = -min((capacity-sediment)*erode_speed,-delta,cell*0.25)*protect
				}
				sediment -= change
				for k, j in indices {
					dy := change*factors[j]
					f.height[k] += dy
					f.wear[k] += dy
					if change < 0 { f.flow[k] -= dy }
				}
			}
			speed = clamp(math.sqrt(speed*speed+max(-delta,0)*4),0.1,12)
			water *= 1-evap
			if water < 0.02 { break }
		}
	}
}

thermal :: proc(f: ^Field, cfg: ^Erosion, weight: f32) {
	talus := clamp(cfg.talus_angle,0.15,2.5)*((f.step.x+f.step.y)*0.5)
	delta := f.scratch
	for _ in 0..<min(cfg.thermal_iters,64) {
		for &d in delta { d = 0 }
		for z in 1..<f.rows-1 {
			for x in 1..<f.cols-1 {
				i := z*f.cols+x
				protect := (1-clamp(f.pad[i],0,1))*clamp(weight,0,1.5)
				if protect <= 0.02 { continue }
				neighbors := [4]int{i-1,i+1,i-f.cols,i+f.cols}
				peak, excess := f32(0), f32(0)
				for j in neighbors {
					d := f.height[i]-f.height[j]
					if d > talus {
						excess += d-talus
						peak = max(peak,d)
					}
				}
				if excess <= 1e-5 { continue }
				amount := 0.45*(peak-talus)*min(protect,1)
				delta[i] -= amount
				for j in neighbors {
					d := f.height[i]-f.height[j]
					if d > talus { delta[j] += amount*((d-talus)/excess) }
				}
			}
		}
		for d, i in delta {
			f.height[i] += d
			f.wear[i] += d*0.35
		}
	}
}

terrace :: proc(f: ^Field, cfg: ^Erosion, weight: f32) {
	steps := f32(cfg.terrace_steps)
	sharp := clamp(cfg.terrace_sharpness*weight,0,1)
	if sharp <= 1e-4 { return }
	lo, hi := math.inf_f32(1),math.inf_f32(-1)
	for y in f.height { lo, hi = min(lo,y),max(hi,y) }
	span := max(hi-lo,0.5)
	for &y, i in f.height {
		protect := 1-clamp(f.pad[i],0,1)
		if protect <= 0.02 { continue }
		t := clamp((y-lo)/span,0,1)*steps
		base := math.floor(t)
		shelf := (base+fade(t-base)*(1-sharp*0.75))/steps
		y += (lo+shelf*span-y)*sharp*protect
	}
}
