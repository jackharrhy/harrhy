#+build !freestanding
package compiler

import "core:testing"
import "core:slice"
import "../world"
import "../wear"

@(test)
model_placement_wear :: proc(t: ^testing.T) {
	// Three copies of the same top. Only the middle one supports a prop.
	context.allocator = context.temp_allocator
	b := new(Build)
	for face, i in ([2][3]wear.Vec{
		{{0,0,0}, {0,0,1}, {1,0,0}},
		{{2.25,0,0.125}, {2.25,0,0.25}, {2.25,0.25,0.125}},
	}) {
		g := new(Model_Inst_Group)
		g.wear = i == 0
		g.vertices = make([]byte, 3*36)
		g.indices = []u32{0,1,2}
		for p, j in face {
			n := wear.Vec{0,1,0} if g.wear else wear.Vec{-1,0,0}
			v := transmute([32]byte)wear.Model_Vertex{p,n,{}}
			copy(g.vertices[36*j:],v[:])
		}
		for j in 0..<(3 if g.wear else 1) {
			append(&g.placements, Model_Placement{
				pos = {f64(j*2),0,0}, has_pos = true, scale = {1,1,1}, patina = byte(j),
			})
		}
		key := Model_Sub_Key{sub=u32(i)}
		b.model_groups[key] = g
		append(&b.model_group_order,key)
	}
	groups, err := model_finishes(b)
	testing.expect(t,err == "")
	testing.expect(t,len(groups) == 3)
	if len(groups) != 3 { return }
	testing.expect(t,len(groups[0].placements) == 2)
	testing.expect(t,groups[0].placements[1].patina == 2)
	testing.expect(t,len(groups[1].placements) == 1)
	testing.expect(t,groups[1].placements[0].patina == 1)
	testing.expect(t,len(groups[1].indices) == 3 && len(groups[0].indices) == 3)
	testing.expect(t,!groups[2].wear)

	// A paint-only edit can share the immutable page, a moved object cannot.
	b.input=&Input{preview=true}
	b.permanent=context.temp_allocator
	b.old,b.next=new(State),new(State)
	_,first_err:=model_finishes(b)
	testing.expect(t,first_err=="")
	first:=b.next.finishes
	defer release(first)
	b.old,b.next=b.next,new(State)
	_,again_err:=model_finishes(b)
	testing.expect(t,again_err=="" && b.next.finishes==first)
	second:=b.next.finishes
	defer release(second)
	b.old,b.next=b.next,new(State)
	b.model_groups[b.model_group_order[1]].placements[0].pos.y=1
	fresh,moved_err:=model_finishes(b)
	defer release(b.next.finishes)
	testing.expect(t,moved_err=="" && b.next.finishes!=first && len(fresh)==2)
}

@(test)
seam_order_across_workers :: proc(t: ^testing.T) {
	// Reverse job completion and include more than one sweep range.
	reverse :: proc(_: rawptr, user: rawptr, count, grain: int, run: world.Span) {
		for i := count; i > 0; i -= grain { run(user, max(i-grain,0), i) }
	}
	tris: [300]wear.Triangle
	for &tri,i in tris {
		x := f32(i/2)*2
		if i%2 == 0 {
			tri = wear.triangle({{x,0,0},{x,0,1},{x+1,0,0}},{0,1,0},{u32(i+1),1})
		} else {
			tri = wear.triangle({{x,0,0},{x,-1,0},{x,0,1}},{-1,0,0},{u32(i+1),1})
		}
	}
	copy := tris
	want := make([]wear.Seam, wear.collect(copy[:],nil))
	defer delete(want)
	wear.collect(copy[:],want)
	got := model_seams(tris[:],{submit=reverse})
	defer delete(got)
	testing.expect(t,len(want)>0 && slice.equal(want,got))
}
