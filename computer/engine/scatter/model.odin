package scatter

import "core:math"
import la "core:math/linalg"

// The project resolves material names. Geometry depends only on style and
// seed, so regions can share the same prototype and instance stream.
Material :: enum u32 { Stone, Rock, Leaf, Bark, Needles }
Face :: struct {
	points: [4]Point,
	uv: [4][2]f64,
	normal: Point,
	count: u32,
	material: Material,
}

emit :: proc(out: ^[dynamic]Face, material: Material, p: []Point) {
	n := la.cross(p[1]-p[0],p[2]-p[0])
	d := la.dot(n,n)
	if d <= 1e-10 { return }
	f := Face{normal=n/math.sqrt(d), count=u32(len(p)), material=material}
	copy(f.points[:],p)
	append(out,f)
}

taper :: proc(out: ^[dynamic]Face, material: Material, profile: [4]f64, sides: int, caps: [2]bool) {
	y0, y1, r0, r1 := profile[0], profile[1], profile[2], profile[3]
	point :: proc(i,n: int, r,y: f64) -> Point {
		angle := 2*math.PI*f64(i%n)/f64(n)
		return {r*math.cos(angle),y,r*math.sin(angle)}
	}
	for i in 0..<sides {
		a, b := point(i,sides,r0,y0), point(i+1,sides,r0,y0)
		c, d := point(i,sides,r1,y1), point(i+1,sides,r1,y1)
		if material == .Bark {
			bark_strip(out,b,a,d,c,sides-1-i,sides,(y1-y0)/(2*math.PI*r0))
		} else {
			emit(out,material,[]Point{a,c,d,b})
		}
		if caps[0] { emit(out,material,[]Point{{0,y0,0},a,b}) }
		if caps[1] { emit(out,material,[]Point{{0,y1,0},d,c}) }
	}
}

lobe :: proc(out: ^[dynamic]Face, origin,size: Point, seed: i64, shrub: i64 = -1) {
	mat: Material = .Leaf if shrub >= 0 else .Rock
	points: [5][7]Point
	for &row,j in points {
		v := math.PI*f64(j)/4
		r,y := math.sin(v), math.cos(v)
		for &p,i in row {
			u := 2*math.PI*f64(i)/7
			a,b := i64(i),i64(j)
			k: f64
			if shrub >= 0 {
				k = 0.82+noise(a*13+b*29+shrub,b*47+a*11,seed)*0.38
			} else {
				k = 0.85+noise(a*17+b*31,b*53+a*7,seed)*0.35
			}
			if j == 0 || j == 4 { k = 1 }
			p = origin+Point{size.x*math.cos(u)*r,size.y*y,size.z*math.sin(u)*r}*k
		}
	}
	for j in 0..<4 {
		for i in 0..<7 {
			next_i := (i+1)%7
			a,b := points[j][i],points[j][next_i]
			c,d := points[j+1][i],points[j+1][next_i]
			if j != 0 { emit(out,mat,[]Point{a,c,b}) }
			if j != 3 { emit(out,mat,[]Point{a if j == 0 else b,c,d}) }
		}
	}
}

prototype :: proc(style: string, seed: i64) -> [dynamic]Face {
	faces: [dynamic]Face
	switch style {
	case "deadfall": deadfall(&faces,seed)
	case "wind_fir":
		fir(&faces,seed,11,6)
	case "fir":
		fir(&faces,seed)
	case "birch":
		birch(&faces,seed)
	case "pillar":
		taper(&faces,.Stone,{-0.4,2.95,0.42,0.36},8,{true,true})
		taper(&faces,.Stone,{2.9,3.3,0.54,0.5},4,{true,true})
	case "boulder":
		lobe(&faces,{0,0.38,0},{1.15,0.72,1.05},seed)
	case "outcrop":
		ledge(&faces,{0,0,0},{1.36,0.8,0.74},seed)
		ledge(&faces,{0.49,-0.15,-0.54},{0.73,0.51,0.54},seed+11)
		ledge(&faces,{-0.38,-0.31,-0.84},{0.52,0.43,0.41},seed+37)
	case "heath", "tussock":
		tuft(&faces,seed,style == "heath")
	case "shrub", "bush":
		// Low spreading evergreen scrub shares the fir coverage shader.
		rng := stream(seed)
		for i in 0..<32 {
			angle := f64(i)*2.399963
			axis := Point{math.cos(angle),0,math.sin(angle)}
			side := Point{-axis.z,0,axis.x}
			t := f64(i)/32
			root := axis*(0.42*t)+Point{0,-0.12,0}
			tip := axis*(0.14+t*uniform(&rng,0.8,1.18))+Point{0,uniform(&rng,0.7,1.14)*(1-0.66*t),0}
			fan := side*uniform(&rng,0.24,0.46)
			emit(&faces,.Needles,[]Point{root-fan,root+fan,tip})
		}
	case:
		taper(&faces,.Bark,{-0.45,2.5,0.16,0.06},6,{false,true})
		taper(&faces,.Leaf,{0.75,2.55,1.32,0.02},7,{true,false})
		taper(&faces,.Leaf,{1.55,3.35,1.02,0.02},7,{true,false})
		taper(&faces,.Leaf,{2.4,4.25,0.7,0.01},7,{true,false})
	}
	return faces
}
