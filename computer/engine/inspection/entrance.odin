package inspection

import "core:fmt"
import "core:math"
import "../../core/kv3"
import "../actors"
import "../source"
import "../solid"
import "../props"

@(private)
portal_issue :: proc(z: ^Zoo,at: int,msg: string) {
	report(z,at,"ZOO004","min/max",msg)
}
@(private)
entrance :: proc(z: ^Zoo,at: int, pieces: []Piece) {
	d := z.site.brushes[at].doc
	resolved := z.site.resolved[at].destination
	if kv3.get(d,0,"dest_pos") >= 0 {
		pos,valid := source.vector(d,"dest_pos")
		resolved = valid
		for x in pos { if math.is_nan(x) || math.is_inf(x) { resolved = false } }
	}
	if !resolved {
		portal_issue(z,at,fmt.aprintf("unresolved portal destination '%s/%s'",kv3.text(d,0,"target_game"),kv3.text(d,0,"target_map")))
	}
	lo,hi,ok := source.bounds(d)
	if !ok { portal_issue(z,at,"missing or invalid portal bounds"); return }
	size := hi-lo
	angle,both := actors.portal_orientation(d,size)
	axis := 0 if abs(angle) == 90 else 2
	width := size[2-axis]
	if width < 2-EPS || size.y < 2.6-EPS {
		portal_issue(z,at,fmt.aprintf("clear opening %.3f x %.3f m below 2.00 x 2.60 m",width,size.y))
	}
	if !both {
		if angle == -90 || angle == 180 { hi[axis] = max(hi[axis],lo[axis]+actors.PORTAL_INSET) }
		else { lo[axis] = min(lo[axis],hi[axis]-actors.PORTAL_INSET) }
	}
	opening: solid.Writer
	solid.box(&opening,lo,hi)
	bottom := props.box_face(lo,hi,-props.Y,1)
	floor := [1]Polygon{bottom[:]}
	sill := floor[:]
	for &p in pieces {
		if len(common(p.cell,opening.words[:])) != 0 {
			id := source.integer(z.site.brushes[p.at].doc,"id",0)
			portal_issue(z,at,fmt.aprintf("portal obstructed by solid #%d",id))
		}
		a,b := p.bounds[0],p.bounds[1]
		if len(sill) == 0 || abs(b.y-lo.y) > 0.020+EPS || a.x >= hi.x || a.z >= hi.z || b.x <= lo.x || b.z <= lo.z { continue }
		floors: for faces := p.cell[7:]; len(faces) > 0; {
			f,poly := unpack(&faces)
			if f.y < 0.70 { continue }
			for v in poly { if abs(v.y-lo.y) > 0.020+EPS { continue floors } }
			sill = peel(sill,footprint(poly))
		}
	}
	if len(sill) > 0 { portal_issue(z,at,"floating or unsupported portal sill (floor required within 20 mm across opening)") }
}
