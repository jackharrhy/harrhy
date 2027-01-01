package solid

import "core:mem/virtual"
import "core:testing"
import "../csg"

@(private)
skin_faces :: proc(cells: []f64) -> int {
	count := 0
	for rest := exterior(cells); len(rest) > 0; {
		for faces := csg.next(&rest)[7:]; len(faces) > 0; {
			_ = csg.next(&faces)
			count += 1
		}
	}
	return count
}

@(test)
shared_plane_after_clipping :: proc(t: ^testing.T) {
	arena: virtual.Arena
	defer virtual.arena_destroy(&arena)
	context.allocator = virtual.arena_allocator(&arena)
	for gap in ([?]f64{0, 1e-14, -1e-14, 2*csg.EPS}) {
		w: Writer
		box(&w, {-1, 0, 0}, {0, 1, 1})
		box(&w, {gap, 0, 0}, {1, 1, 1})
		testing.expect_value(t, skin_faces(w.words[:]), 10 if gap < csg.EPS else 12)
	}
}

@(test)
curved_cutter_directions :: proc(t: ^testing.T) {
	// The same octant angle from two libm implementations.
	a := csg.direction_component(0.38268343236508956)
	b := csg.direction_component(0.38268343236509034)
	testing.expect_value(t, a, b)
	testing.expect(t, abs(a-0.38268343236509) < 1e-12)
	testing.expect_value(t, csg.direction_component(-1e-16), 0.0)
}
