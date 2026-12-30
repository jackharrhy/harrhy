// Subset a decoded typeface into a Slug sheet. The cart SDK owns the FGS1
// schema, canonical floats, contour closing, bounding boxes and serialization.
package font

import "computer:vector"
import "../outline"

@(private)
Point :: [2]f32

// The Slug codec uses quadratic curves. Subdivide each cubic twice before
// matching endpoints and midpoint to preserve the original printed outlines.
@(private)
cubic :: proc(b: vector.Canvas, a,c,d,z: Point, depth: int) {
	if depth == 0 {
		q := 0.75*(c+d)-0.25*(a+z)
		vector.quad_to(b,q.x,q.y,z.x,z.y)
		return
	}
	ab,bc,cd := (a+c)*0.5,(c+d)*0.5,(d+z)*0.5
	left,right := (ab+bc)*0.5,(bc+cd)*0.5
	mid := (left+right)*0.5
	cubic(b,a,ab,left,mid,depth-1)
	cubic(b,mid,right,cd,z,depth-1)
}

@(private)
draw :: proc(b: vector.Canvas, commands: []outline.Curve, scale: f32) -> u32 {
	axis := Point{scale,-scale}
	vector.shape_begin(b,0)
	cur: Point
	for c in commands {
		p := c.points[0]*axis
		switch c.op {
		case .Move: vector.move_to(b,p.x,p.y)
		case .Line: vector.line_to(b,p.x,p.y)
		case .Quad:
			z := c.points[1]*axis
			vector.quad_to(b,p.x,p.y,z.x,z.y)
			cur = z
			continue
		case .Cubic:
			z := c.points[2]*axis
			cubic(b,cur,p,c.points[1]*axis,z,2)
			cur = z
			continue
		case .Close: vector.close_path(b)
		}
		cur = p
	}
	return vector.shape_end(b)
}

bake :: proc(source, dst: []byte) -> ([]byte,string) {
	face, err := outline.open(source)
	if err != "" { return nil, err }
	defer outline.close(&face)
	// The SDK limits all six FGS1 types together to 4 MiB per slab.
	work := make([]u64,4194304/8)
	defer delete(work)
	b := vector.begin_font(raw_data(work),u32(len(work)*8))
	if b == nil { return nil,"cannot initialize Slug font sheet" }
	scale := 1/face.em
	vector.font_metrics(b,max(0,face.ascender*scale),min(0,face.descender*scale),max(0,face.gap*scale))
	ranges := [10][2]u32{
		{0x20,0x7e},{0xa0,0xff},{0x2010,0x2027},{0x2030,0x203e},
		{0x2190,0x21ff},{0x2200,0x2265},{0x2300,0x23ff},{0x2500,0x257f},
		{0x25a0,0x25ff},{0xfffd,0xfffd},
	}
	has_shapes := false
	for r in ranges {
		for cp in r[0]..=r[1] {
			id := outline.index(&face,cp)
			if id == 0 { continue }
			g, ok := outline.glyph(&face,id)
			if !ok { return nil, "invalid TrueType outline" }
			shape := draw(b,g.commands,scale)
			has_shapes = has_shapes || shape != max(u32)
			vector.glyph_metric(b,cp,shape,g.advance*scale,g.bearing*scale)
		}
	}
	if !has_shapes { return nil,"font bake produced zero glyphs or curves" }
	slab := vector.finish(b,dst)
	if len(slab) == 0 { return nil,"font exceeds the FGS1 sheet limits" }
	return slab,""
}
