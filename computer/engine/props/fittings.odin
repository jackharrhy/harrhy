package props

door :: proc(b: ^Builder, owner: u32, lo,hi,axis: Point, short: int) {
	axes := Axes
	size := hi-lo
	mid := lo+size*0.5
	block(b,owner,mid,size,{0.56,0.32,0.16})
	long := 2-short
	plate := size
	plate[short] += 0.012
	plate[long] *= 0.86
	plate.y *= 0.4
	for sign in ([2]f64{-1,1}) {
		block(b,owner,mid+Y*(sign*size.y*0.23),plate,{0.41,0.22,0.12})
	}
	grip := Point{0.08,0.34,0.08}
	grip[short] = 0.12
	block(b,owner,mid+axis*(size[short]/2+0.055)+axes[long]*(size[long]*0.34),grip,{1,0.81,0.3})
}

// Glass keeps its authored collision plane until the impact is accepted.
glass :: proc(b: ^Builder, owner: u32, lo,hi: Point, short: int) {
	axes := Axes
	size := hi-lo
	mid := lo+size*0.5
	long := 2-short
	for i in ([2]int{1,long}) {
		strip := size
		strip[short],strip[i] = 0.05,0.045
		for side in ([2]f64{-1,1}) {
			block(b,owner,mid+axes[i]*(side*(size[i]-0.045)/2),strip,{0.44,0.93,1})
		}
	}
	for side in ([2]f64{-0.35,0.21}) {
		for dx in ([2]f64{0,0.025}) {
			x := side+dx
			p: [4]Point
			for uv,i in ([4][2]f64{{x,-0.21},{x+0.009,-0.21},{x+0.15,0.17},{x+0.141,0.17}}) {
				p[i] = mid+axes[long]*(size[long]*uv.x)+Y*(size.y*uv.y)
			}
			for sign in ([2]f64{-1,1}) {
				quad(batch(b,owner),p,Point{}+axes[short]*sign,{0.69,0.92,1})
			}
		}
	}
}
