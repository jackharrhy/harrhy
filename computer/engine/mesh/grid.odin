package mesh

import "core:math"

// Cubic Hermite correction to a straight edge. Limit slopes at extrema
// so a ridge rounds off without inventing a higher summit.
bend :: proc(a,b,c,d,t:f32) -> f32 {
    delta := c-b
    if delta == 0 { return 0 }
    l,r := b-a,d-c
    m := 2*l*delta/(l+delta) if l*delta > 0 else 0
    n := 2*r*delta/(r+delta) if r*delta > 0 else 0
    return t*(1-t)*((1-t)*(m-delta)-t*(n-delta))
}

// Blend the four edge curves over the survey quad. The outer edges
// remain linear where the neighbouring field has a different lattice.
curved_height :: proc(g: ^$G, nx,nz,i,j,k: u32, $get: proc(^G,u32,u32)->f32) -> f32 {
    x,z := min(i/k,nx-1),min(j/k,nz-1)
    u,v := f32(i-x*k)/f32(k),f32(j-z*k)/f32(k)
    a,b := get(g,x,z),get(g,x+1,z)
    c,d := get(g,x,z+1),get(g,x+1,z+1)
    y := (a*(1-u)+b*u)*(1-v)+(c*(1-u)+d*u)*v
    if u != 0 && u != 1 && nx > 1 {
        l,r := max(1,x)-1,min(nx,x+2)
        if z > 0 { y += (1-v)*bend(get(g,l,z),a,b,get(g,r,z),u) }
        if z+1 < nz { y += v*bend(get(g,l,z+1),c,d,get(g,r,z+1),u) }
    }
    if v != 0 && v != 1 && nz > 1 {
        l,r := max(1,z)-1,min(nz,z+2)
        if x > 0 { y += (1-u)*bend(get(g,x,l),a,c,get(g,x,r),v) }
        if x+1 < nx { y += u*bend(get(g,x+1,l),b,d,get(g,x+1,r),v) }
    }
    y = clamp(y,min(a,b,c,d),max(a,b,c,d))
    return y
}

grid_y :: proc(g: ^Grid,x,z: u32) -> f32 { return g.positions[z*g.cols+x].y }

// Both road draping and instance placement use the final graded vertices.
Grid :: struct {
	positions: [][3]f32,
	cols, rows: u32,
	paint: [][4]f32,
	normals: [][3]f32,
	pitch: f32,
}

// Locate a point on the actual axis. Crops may contain partial cells.
grid_coord :: proc(g: Grid,p: f64,z: bool) -> f64 {
	stride := int(g.cols) if z else 1
	dim := 2 if z else 0
	a,b := 0,int(g.rows if z else g.cols)-1
	for b-a>1 {
		m := (a+b)/2
		if f64(g.positions[m*stride][dim])<=p { a=m } else { b=m }
	}
	l,r := f64(g.positions[a*stride][dim]),f64(g.positions[b*stride][dim])
	return f64(a)+clamp((p-l)/(r-l),0,1)
}

height :: proc(g: Grid, x,z: f64, surface := false) -> (f64, bool) {
	if g.cols < 2 || g.rows < 2 || u64(g.cols)*u64(g.rows) != u64(len(g.positions)) { return 0, false }
	a := g.positions
	lo, hi := Point(a[0]), Point(a[len(a)-1])
	if !(x >= lo.x && x <= hi.x && z >= lo.z && z <= hi.z && hi.x > lo.x && hi.z > lo.z) { return 0, false }
	nx, nz := int(g.cols)-1, int(g.rows)-1
	u,v := grid_coord(g,x,false),grid_coord(g,z,true)
	i, j := min(int(u), nx-1), min(int(v), nz-1)
	at := j*(nx+1)+i
	if surface {
		pitch := f64(g.pitch) if g.pitch > 0 else max((hi.x-lo.x)/f64(nx),(hi.z-lo.z)/f64(nz))
		k := u32(1)
		for k < 16 && pitch >= 1.9*f64(k) { k *= 2 }
		if k > 1 {
			grid := g
			sx,sz := u*f64(k),v*f64(k)
			ix,iz := min(u32(sx),u32(nx)*k-1),min(u32(sz),u32(nz)*k-1)
			fx,fz := sx-f64(ix),sz-f64(iz)
			h0 := curved_height(&grid,g.cols-1,g.rows-1,ix,iz,k,grid_y)
			h1 := curved_height(&grid,g.cols-1,g.rows-1,ix+1,iz+1,k,grid_y)
			h2 := curved_height(&grid,g.cols-1,g.rows-1,ix+u32(fx>fz),iz+u32(fz>=fx),k,grid_y)
			return f64(h0)*(1-max(fx,fz))+f64(h1)*min(fx,fz)+f64(h2)*abs(fx-fz), true
		}
		// Match the 00 -> 11 diagonal in terrain.build and collision.
		tx, tz := u-f64(i), v-f64(j)
		p, q := f64(a[at].y), f64(a[at+nx+2].y)
		r := f64(a[at+1 if tx > tz else at+nx+1].y)
		return p*(1-max(tx,tz))+q*min(tx,tz)+r*abs(tx-tz), true
	}
	row :: proc(a: [][3]f32, at: int, t: f64) -> f64 {
		l, r := f64(a[at].y), f64(a[at+1].y)
		return l+t*(r-l)
	}
	b, c := row(a,at,u-f64(i)), row(a,at+nx+1,u-f64(i))
	return b+(v-f64(j))*(c-b), true
}

highest :: proc(grids: []Grid, x,z: f64, surface := false) -> (y: f64, owner: int) {
	owner = -1
	for g,i in grids {
		if h,ok := height(g,x,z,surface); ok && (owner < 0 || h > y) { y, owner = h, i }
	}
	return
}

slope :: proc(g: Grid, x,z: f64) -> f64 {
	if _,ok := height(g,x,z); !ok { return 0 }
	lo, hi := Point(g.positions[0]), Point(g.positions[len(g.positions)-1])
	dx, dz := (hi.x-lo.x)/f64(g.cols-1), (hi.z-lo.z)/f64(g.rows-1)
	eps := clamp(min(dx,dz)*0.25, 0.1, 1)
	a, b := max(x-eps,lo.x), min(x+eps,hi.x)
	c, d := max(z-eps,lo.z), min(z+eps,hi.z)
	l, _ := height(g,a,z)
	r, _ := height(g,b,z)
	f, _ := height(g,x,c)
	h, _ := height(g,x,d)
	sx, sz := (r-l)/max(b-a,0.001), (h-f)/max(d-c,0.001)
	return math.atan(math.hypot(sx,sz))*(180/math.PI)
}
