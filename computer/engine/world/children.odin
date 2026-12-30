package world

import "core:slice"
import "../../core/kv3"
import "../csg"
import "../material"
import "../mesh"
import "../solid"
import "../source"
import "../actors"
import "../props"
import "../irradiance"

// Only externally tessellated glyphs need a supplied cell stream.
External :: struct {
	child: int,
	cells: []f64,
}
Compound :: struct {
	doc: kv3.Document,
	glyphs: []External,
}
Child :: struct {
	doc: kv3.Document,
	cells: []f64,
}

children :: proc(src: Compound) -> ([]Child,string) {
	d := src.doc
	a := kv3.get(d,0,"brushes")
	if a < 0 || d[a].kind != .Array { return nil,"" }
	out := make([]Child,d[a].count)
	at := a+1
	for &child,i in out {
		part := slice.clone(d[at:d[at].next])
		for &v in part { v.next -= at }
		child.doc = part
		if kv3.text(part,0,"kind") == "text" {
			for ext in src.glyphs {
				if ext.child == i { child.cells = ext.cells; break }
			}
			if len(child.cells) == 0 || !csg.valid(child.cells) { return nil,"missing text geometry" }
		} else { child.cells = solid.brush(part) }
		at = d[at].next
	}
	return out,""
}

child_finish :: proc(d: kv3.Document, n: mesh.Point, resolver: material.Resolver,
                     fallback := "", instance := false) -> material.Finish {
	keys := material.FACES
	name,_ := material.face_material(d,keys[material.side(d,n)])
	if instance && name == "" { name = fallback if fallback != "" else "concrete" }
	return material.painted(material.resolve(resolver,name),material.tint(d),!instance)
}


// Lower children once. Interactive bounds, collision and render geometry
// must all be computed from the same set of clipped faces.
entity :: proc(builder: ^props.Builder, src: actors.Input, glyphs: []External,
               resolve: material.Resolver, light,day: irradiance.View) -> (actor: actors.Actor, contacts: []byte, err: string) {
	d := src.brush
	items,failure := children({d,glyphs})
	if failure != "" { return {},nil,failure }
	input := src
	points: [dynamic]mesh.Point
	if len(src.rule) != 0 {
		for item in items {
			for cells := item.cells; len(cells) > 0; {
				for sides := csg.next(&cells)[7:]; len(sides) > 0; {
					append(&points,..slice.reinterpret([]mesh.Point,csg.next(&sides)[5:]))
				}
			}
		}
		input.points = points[:]
	}
	actor,_,err = actors.lower(builder,input,light)
	if err != "" { return }
	follow := actor.kind == .Follow
	origin,_ := source.position(d)
	rot,_ := source.vector(d,"rot")
	physics := kv3.text(d,0,"physics")
	if follow {
		origin = {}
		if a := kv3.get(d,0,"params"); a >= 0 {
			k := kv3.get(d,a,"face_path")
			if k < 0 || d[k].kind != .Bool || d[k].value.integer != 0 { rot = {} }
		}
	}
	visible := actor.kind == .None || follow
	body := physics == "kinematic" if follow else physics != "none"
	collision: [dynamic]byte
	for item in items {
		collides := body && source.flag(item.doc,"solid",true)
		slot := src.slot if follow else u32(collides)
		for cells := item.cells; len(cells) > 0; {
			for sides := csg.next(&cells)[7:]; len(sides) > 0; {
				f := csg.next(&sides)
				local := mesh.Point{f[1],f[2],f[3]}
				finish := child_finish(item.doc,local,resolve)
				face := slice.clone(slice.reinterpret([]mesh.Point,f[5:]))
				for &p in face { p = origin+source.rotate(p,rot) }
				n := source.rotate(local,rot)
				if visible {
					dst := props.batch(builder,slot,finish.tile)
					geometry := mesh.Face{points=face,normal=n,paint=finish.tint,slot=finish.slot,
					                      scale=-finish.scale if finish.tile != 0 else finish.scale}
					props.lit_face(dst,geometry,day if follow else light,&collision if collides else nil)
				} else if collides {
					at := len(collision)
					resize(&collision,at+48*(len(face)-2))
					nbytes := mesh.collide(collision[at:],face,n)
					resize(&collision,at+nbytes)
				}
			}
		}
	}
	contacts = collision[:]
	return
}
