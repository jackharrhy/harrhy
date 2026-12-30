// A track stores f32 samples for the game and retains an f64 distance for
// authoring. Sampling and cross-section orientation are separate so a caller
// can fit the centreline to terrain before deciding which way is up.
package mesh

import "core:math"
import la "core:math/linalg"

Track :: struct {
	points: [][4]f32,
	length: f64,
	closed, smooth: bool,
}

Frame :: struct {
	pos, side, up: [3]f64,
	dist: f64,
}

@(private)
steps :: proc(n: int, smooth: bool) -> int {
	return smooth && n > 2 ? 8 : 1
}

sample_count :: proc(n: int, closed, smooth: bool) -> int {
	if n < 2 || n > (max(int)-1)/8 { return 0 }
	return (closed ? n : n-1)*steps(n, smooth)+1
}

sample_path :: proc(src: [][3]f32, closed, smooth: bool, dst: [][4]f32) -> (Track, bool) {
	n := len(src)
	if n < 2 || len(dst) != sample_count(n, closed, smooth) { return {}, false }
	total: f64
	last := src[0]
	stride := steps(n, smooth)
	for &sample, k in dst {
		i := k/stride
		point := src[i%n]
		if k%stride != 0 {
			t := f32(k%stride)/f32(stride)
			a := src[closed ? (i+n-1)%n : max(0, i-1)]
			b := point
			c := src[(i+1)%n]
			d := src[closed ? (i+2)%n : min(n-1, i+2)]
			// Keep the polynomial evaluation order used by shipped paths.
			// Reassociating the basis changes f32 contacts on long roads.
			point = 0.5*(2*b+(c-a)*t+(2*a-5*b+4*c-d)*(t*t)+(-a+3*b-3*c+d)*(t*t*t))
		}
		total += f64(la.length(point-last))
		last = point
		sample = {point.x, point.y, point.z, f32(total)}
	}
	if !(total > 0.01) || math.is_inf(f32(total)) { return {}, false }
	return {dst, total, closed, smooth}, true
}

@(private)
RIGHT :: [3]f64{1,0,0}
@(private)
UP :: [3]f64{0,1,0}

@(private)
locate :: proc(track: Track, distance: f64) -> Frame {
	points := track.points
	d := clamp(distance, 0, track.length)
	if track.closed {
		d = math.mod(distance, track.length)
		if d < 0 { d += track.length }
	}
	lo, hi := 0, len(points)-1
	for lo+1 < hi {
		mid := (lo+hi)/2
		if f64(points[mid].w) <= d { lo = mid } else { hi = mid }
	}
	a, b := points[lo], points[hi]
	t := f32(clamp((d-f64(a.w))/max(f64(b.w-a.w), 0.00001), 0, 1))
	pos := a.xyz+(b.xyz-a.xyz)*t
	dir := cast([3]f64)(b.xyz-a.xyz)
	if la.length2(dir) < 0.000001 { dir = {0,0,-1} }
	side := la.cross(la.normalize(dir), UP)
	side = la.length2(side) > 0.0001 ? la.normalize(side) : RIGHT
	return {cast([3]f64)(pos), side, UP, distance}
}

// A positive span describes a short painted segment. A full closed spine
// reserves a final seam frame, filled after projection and orientation.
frame_count :: proc(track: Track, drape: bool, span: f64) -> int {
	if len(track.points) < 2 || !(track.length > 0.01) || math.is_inf(track.length) { return 0 }
	if span > 0 { return int(clamp(math.ceil(span/1.5), 1, 16))+1 }
	if !track.closed && !track.smooth && !drape { return len(track.points) }
	return int(clamp(math.ceil(track.length/3), track.closed ? 12 : 8, 256))+1
}

frames :: proc(track: Track, drape: bool, start, span: f64, dst: []Frame) -> bool {
	if len(dst) < 2 || len(dst) != frame_count(track, drape, span) { return false }
	if span == 0 && !track.closed && !track.smooth && !drape {
		for point, i in track.points {
			dst[i] = {cast([3]f64)(point.xyz), RIGHT, UP, f64(point.w)}
		}
		return true
	}
	for &f, i in dst {
		t := f64(i)/f64(len(dst)-1)
		f = locate(track, span > 0 ? start+span*t : t*track.length)
	}
	return true
}

orient :: proc(frames: []Frame, closed: bool) -> bool {
	n := len(frames)-(closed ? 1 : 0)
	if n < 2 { return false }
	last := RIGHT
	for &f, i in frames[:n] {
		a := closed ? (i+n-1)%n : max(i-1, 0)
		b := closed ? (i+1)%n : min(i+1, n-1)
		dir := frames[b].pos-frames[a].pos
		tangent := la.length2(dir) < 0.00001 ? [3]f64{0,0,-1} : la.normalize(dir)
		right := la.cross(tangent, UP)
		if la.length2(right) < 0.0001 {
			right = last-tangent*la.dot(last, tangent)
			right = la.length2(right) > 0.0001 ? la.normalize(right) : RIGHT
		} else {
			right = la.normalize(right)
			if i > 0 && la.dot(right, last) < 0 { right = -right }
		}
		up := la.cross(right, tangent)
		up /= max(la.length(up), 1e-7)
		f.side, f.up = right, up.y < 0 ? -up : up
		last = right
	}
	if closed {
		frames[n] = frames[0]
		frames[n].dist = frames[n-1].dist+la.length(frames[0].pos-frames[n-1].pos)
	}
	return true
}
