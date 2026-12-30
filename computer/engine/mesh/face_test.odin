#+build !freestanding
package mesh

import "core:mem"
import "core:testing"
import "../irradiance"

// The offline path defers shading and retains exact f64 sample positions.
// Resolve those samples individually and compare against the live packet.
check_face :: proc(t: ^testing.T, f: Face, scene: irradiance.View) {
	size := face(f, scene, 0)
	testing.expect(t, size.vertices >= 4)
	bytes := 36*size.vertices + 4*size.indices + 48*size.faces
	live := make([]byte, bytes)
	defer delete(live)
	baked := make([]byte, bytes)
	defer delete(baked)
	samples := make([]irradiance.Sample, size.vertices)
	defer delete(samples)
	for packet, i in ([2][]byte{live, baked}) {
		offset := 36*size.vertices
		end := offset + 4*size.indices
		buffers := Buffers{packet[:offset], packet[offset:end], packet[end:], nil}
		if i == 1 { buffers.samples = samples }
		testing.expect(t, face(f, scene, 0, buffers) == size)
	}
	for s, i in samples {
		irradiance.sample(cast(^[12]byte)&baked[36*i+24], s, scene)
	}
	testing.expect(t, mem.compare(live, baked) == 0)
}

@(test)
flat_and_spatial_lighting :: proc(t: ^testing.T) {
	points := [?]Point{{0,0,0},{0,0,1},{1,0,1},{1,0,0}}
	n := Point{0,1,0}
	corners := [?]Point{n,n,{0.6,0.8,0},n}
	f := Face{points = points[:], normal = n, scale = 0.5, paint = {0.2,0.6,0.7},
	          has_uv = true, u_axis = {1,0,0,0.2}, v_axis = {0,0,1,0.3}}
	stamps := [?]f64{0,0,0, 1,0,0, 0,1,0, 0,0,1, 1,1,1, 0.5,0.5,0.5,0.85,1,0,0}
	lamps := [?]irradiance.Light{{axis = n, energy = 1, rgb = {0.9,0.7,0.6}, cone = -3, shadows = true}}
	occluder := [?]f64{-0.1,0.3,-0.1, 0.45,0.7,0.45, 8,0}
	buf: [35]f64
	for slot in ([2]u32{0,3}) {
		f.slot = slot
		for spacing in ([2]f64{0,0.25}) {
			ambient := [3]Point{{0.02,0.03,0.04},{0.2,0.1,0.2},{}}
			irradiance.packet(buf[:27], lamps[:], nil, ambient, false, spacing)
			scene := irradiance.view(buf[:27])
			check_face(t, f, scene)
			f.stamps = stamps[:]
			check_face(t, f, scene)
			f.stamps = nil
			f.corners = corners[:]
			check_face(t, f, scene)
			f.corners = nil
			irradiance.packet(buf[:], lamps[:], occluder[:], ambient, true, spacing)
			check_face(t, f, irradiance.view(buf[:]))
			local := [?]irradiance.Light{{pos = {0,1,0}, energy = 1, rgb = {1,0.7,0.4}, range = 2, cone = -2, decay = 2}}
			irradiance.packet(buf[:27], local[:], nil, ambient, false, spacing)
			check_face(t, f, irradiance.view(buf[:27]))
		}
	}
}
