// The font provider supplies raw outline commands. Tessellation, winding,
// layout and fitting are identical for the reference editor and a cold bake.
package solid

import "core:math"
import la "core:math/linalg"
import "core:slice"
import "core:strings"
import "core:unicode"
import glyphs "../../core/media/outline"

Pen :: [2]f64
Curve :: glyphs.Curve
Glyph :: struct {
	commands: []Curve,
	kern, advance: f64,
}
Font :: struct {
	em, space, line: f64,
	handle: rawptr,
	glyph: proc(handle: rawptr, left, ch: rune) -> Glyph,
}

@(private)
Outline :: struct {
	contours: [dynamic][]Pen,
	path: [dynamic]Pen,
	tolerance: f64,
}

@(private)
line_to :: proc(o: ^Outline,p: Pen) {
	if len(o.path) == 0 || la.length2(o.path[len(o.path)-1]-p) >= 1e-10 { append(&o.path,p) }
}

@(private)
quad_to :: proc(o: ^Outline,a,b,c: Pen,depth := 0) {
	if depth >= 6 || la.length2(b-(a+c)*0.5)*0.25 <= o.tolerance { line_to(o,c); return }
	q,r := (a+b)*0.5,(b+c)*0.5
	mid := (q+r)*0.5
	quad_to(o,a,q,mid,depth+1)
	quad_to(o,mid,r,c,depth+1)
}

@(private)
cubic_to :: proc(o: ^Outline,a,b,c,d: Pen,depth := 0) {
	p1,p2 := a+(d-a)/3,a+(d-a)*(2.0/3)
	if depth >= 6 || max(la.length2(b-p1),la.length2(c-p2)) <= o.tolerance*4 { line_to(o,d); return }
	q,r,s := (a+b)*0.5,(b+c)*0.5,(c+d)*0.5
	u,v := (q+r)*0.5,(r+s)*0.5
	mid := (u+v)*0.5
	cubic_to(o,a,q,u,mid,depth+1)
	cubic_to(o,mid,v,s,d,depth+1)
}

@(private)
signed_area :: proc(points: []Pen) -> f64 {
	total: f64
	prev := points[len(points)-1]
	for p in points {
		total += (prev.x-p.x)*(prev.y+p.y)
		prev = p
	}
	return total*0.5
}

@(private)
close_path :: proc(o: ^Outline) {
	p := o.path[:]
	if len(p)>=2 && la.length2(p[0]-p[len(p)-1])<1e-10 { p = p[:len(p)-1] }
	if len(p)>=3 && abs(signed_area(p))>1e-6 {
		append(&o.contours,p)
		o.path = {}
	} else { clear(&o.path) }
}

@(private)
encloses :: proc(path: []Pen,pt: Pen) -> bool {
	inside := false
	q := path[len(path)-1]
	for p in path {
		if (p.y>pt.y) != (q.y>pt.y) && pt.x < (q.x-p.x)*(pt.y-p.y)/(q.y-p.y)+p.x { inside = !inside }
		q = p
	}
	return inside
}

@(private)
orient :: proc(contours: [][]Pen) {
	for path,i in contours {
		sample := (path[0]+path[1])*0.5
		depth := 0
		for other,j in contours {
			if i != j && encloses(other,sample) { depth += 1 }
		}
		if (signed_area(path)>0) != (depth%2 == 0) { slice.reverse(path) }
	}
}

outline :: proc(commands: []Curve, origin: Pen, tolerance: f64) -> [][]Pen {
	o := Outline{tolerance=tolerance*tolerance}
	for cmd in commands {
		p: [3]Pen
		for v,i in cmd.points { p[i] = origin+cast(Pen)v }
		switch cmd.op {
		case .Move: close_path(&o); line_to(&o,p[0])
		case .Line: line_to(&o,p[0])
		case .Quad:
			start := o.path[len(o.path)-1] if len(o.path)>0 else p[1]
			quad_to(&o,start,p[0],p[1])
		case .Cubic:
			start := o.path[len(o.path)-1] if len(o.path)>0 else p[2]
			cubic_to(&o,start,p[0],p[1],p[2])
		case .Close: close_path(&o)
		}
	}
	close_path(&o)
	orient(o.contours[:])
	return o.contours[:]
}

lettering :: proc(font: Font,text: string) -> [][][]Pen {
	label := "COMPUTER" if strings.trim_space(text) == "" else text
	space := font.space if font.space>0 else font.em*0.5
	step := max(font.em,font.line)
	tolerance := max(1.0,font.em*0.008)
	rows: [dynamic][][]Pen
	pen: Pen
	left: rune
	for ch in label {
		switch ch {
		case '\n': pen.x = 0; pen.y -= step; left = 0
		case '\r': pen.x = 0; left = 0
		case '\t': pen.x += space*4; left = 0
		case:
			if unicode.is_control(ch) { continue }
			g := font.glyph(font.handle,left,ch)
			pen.x += g.kern
			paths := outline(g.commands,pen,tolerance)
			if len(paths)>0 { append(&rows,paths) }
			pen.x += g.advance if g.advance >= 0 else space
			left = ch
		}
	}
	return rows[:]
}

// Keep equal glyph scale in X and Y. Fit the rotated box once more to
// accommodate oblique lettering without protruding through the wall.
fit_text :: proc(size: [3]f32, bounds: Point, axes: [3]Point) -> Point {
	world,mesh,limits: Point
	for x,i in size {
		world[i] = f64(max(abs(x),0.05))
		mesh[i] = max(bounds[i],1e-4)
	}
	for axis,i in axes {
		lim := math.inf_f64(1)
		for x,j in axis { if abs(x)>1e-4 { lim = min(lim,world[j]/abs(x)) } }
		limits[i] = max(lim,0.05) if !math.is_inf(lim) else 0.05
	}
	xy := min(limits.x/mesh.x,limits.y/mesh.y)
	scale := Point{xy,xy,limits.z/mesh.z}
	extent := mesh*scale
	k := f64(1)
	for x,j in world {
		width := abs(axes[0][j])*extent.x+abs(axes[1][j])*extent.y+abs(axes[2][j])*extent.z
		k = min(k,x/max(width,1e-6))
	}
	return scale*k
}
