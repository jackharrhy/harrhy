package scatter

import "core:math"

// Tilted bedding with a broken shoulder. Extend the foot underground
// so the same stone works on a level patch and across a steep bank.
@(private)
ledge :: proc(faces: ^[dynamic]Face, origin, size: Point, seed: i64) {
	rng := stream(seed)
	profile := [4][2]f64{{1.08,-1.85},{1,0.12},{0.82,0.60},{0.49,0.89}}
	outline := [8][2]f64{{1,0.36},{0.69,0.92},{-0.46,1},{-0.97,0.51},{-1,-0.41},{-0.55,-0.88},{0.47,-1},{0.94,-0.6}}
	dip := uniform(&rng,-0.22,0.18)
	ring: [4][8]Point
	for v,i in outline {
		edge := v*uniform(&rng,0.79,1.13)
		for layer,j in profile {
			xz := edge*layer.x*uniform(&rng,0.92,1.08)
			y := layer.y+uniform(&rng,-0.10,0.10)+dip*xz.x+0.28*xz.y
			ring[j][i] = origin+size*Point{xz.x-0.1*y,y,xz.y}
		}
	}
	for i in 0..<len(outline) {
		k := (i+1)%len(outline)
		for j in 1..<len(ring) {
			a,b := ring[j-1][i],ring[j-1][k]
			c,d := ring[j][i],ring[j][k]
			emit(faces,.Rock,[]Point{a,c,d})
			emit(faces,.Rock,[]Point{a,d,b})
		}
		emit(faces,.Rock,[]Point{origin+size*Point{0,1.02,0},ring[3][k],ring[3][i]})
		emit(faces,.Rock,[]Point{origin+size*Point{0,-1.9,0},ring[0][i],ring[0][k]})
	}
}

// Several sprays share a root. Blades taper toward the windward tip.
// Both sides are visible when the entire tuft is smaller than a pixel.
@(private)
tuft :: proc(faces: ^[dynamic]Face, seed: i64, woody: bool) {
	rng := stream(seed)
	for i in 0..<(23 if woody else 14) {
		u := f64(i)*2.39996+uniform(&rng,-0.23,0.23)
		dir := Point{math.cos(u),0,math.sin(u)}
		side := Point{-dir.z,0,dir.x}
		r := uniform(&rng,0.03,0.35)
		h := uniform(&rng,0.27,0.55)*(1.15-r)
		base := dir*r+Point{0,-0.17,0}
		bend := dir*(r+0.09)+Point{0,h*0.58,0}
		tip := dir*(r*1.4+0.13)+Point{0.09,h,0}
		w := side*uniform(&rng,0.019,0.049)
		if woody {
			base = base*0.52
			tip.y += 0.16
			w *= 1.8
		}
		for sign in ([2]f64{-1,1}) {
			edge := sign*w
			emit(faces,.Leaf,[]Point{base-edge,base+edge,bend+edge,bend-edge})
			emit(faces,.Leaf,[]Point{bend-edge,bend+edge,tip})
		}
	}
}
