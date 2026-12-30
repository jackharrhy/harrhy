package lighting

import "core:slice"
import "../irradiance"
import le "core:encoding/endian"

// Position, normal, paint, finish and emission are an exact key. Matching on a
// vertex index loses correspondence as soon as a cut reorders faces.
Sample :: irradiance.Sample
Key :: [len(Sample)]u64
Job :: struct {
	input: Sample,
	previous: int, // one-based, zero for a new sample
}
Colors :: [2][12]byte

plan :: proc(inputs: []Sample, previous: []Job, jobs: []Job, slots: []int) -> int {
	if len(slots) != len(inputs) || len(jobs) < len(inputs) { return -1 }
	if len(inputs) == 0 { return 0 }
	table, err := make(map[Key]int, len(inputs))
	if err != nil { return -1 }
	defer delete(table)
	n := 0
	for &v, i in inputs {
		_, id, fresh, failure := map_entry(&table, transmute(Key)v)
		if failure != nil { return -1 }
		if fresh {
			id^ = n
			jobs[n] = {v, 0}
			n += 1
		}
		slots[i] = id^
	}
	for &job, i in previous {
		if id, found := table[transmute(Key)job.input]; found { jobs[id].previous = i+1 }
	}
	return n
}

Scene :: struct {
	off, on: []f64,
	lights: []Light,
	changes: []Bounds,
	contact, all: bool,
}

dirty :: proc(scene: ^Scene, v: ^Sample) -> bool {
	if scene.all { return true }
	p := Point{v[0], v[1], v[2]}
	return affected({p, p}, scene.changes, scene.contact, scene.lights)
}

shade :: proc(scene: ^Scene, jobs: []Job, prior, output: []Colors) {
	off := irradiance.view(scene.off)
	on: irradiance.View
	if len(scene.on) > 0 { on = irradiance.view(scene.on) }
	for &job, i in jobs {
		if job.previous != 0 && !dirty(scene, &job.input) {
			output[i] = prior[job.previous-1]
			continue
		}
		irradiance.sample(&output[i][0], job.input, off)
		if len(scene.on) > 0 {
			irradiance.sample(&output[i][1], job.input, on)
		} else {
			output[i][1] = output[i][0]
		}
	}
}

// Worker output is always committed in source order. A switch stores
// only the vertices whose RGBD differs between the two lighting states.
publish :: proc(vertices, relays: []byte, first: int, projected: bool, slots: []int, colors: []Colors) -> int {
	start := 0 if projected else 8
	n := 0
	for slot, i in slots {
		base, peak := colors[slot][0], colors[slot][1]
		copy(vertices[36*i+24+start:][:12-start], base[start:])
		if len(relays) > 0 && !slice.equal(base[8:], peak[8:]) {
			le.put_u32(relays[n:], .Little, u32(first+i))
			copy(relays[n+4:n+8], base[8:])
			copy(relays[n+8:n+12], peak[8:])
			n += 12
		}
	}
	return n
}

Patch :: struct {
	end: int,
	data: [12]byte,
}

// Only unchanged, unswitched geometry has a stable order. Report actual
// byte differences so a clean receiver never has to copy its batches.
diff :: proc(scene: ^Scene, inputs: []Sample, before, after: []f64, compare: bool,
             vertices: []byte, projected: bool, patches: []Patch) -> int {
	off := irradiance.view(scene.off)
	start := 0 if projected else 8
	n := 0
	for &v, i in inputs {
		if !dirty(scene, &v) { continue }
		if compare && !irradiance.visibility_changed({v[0],v[1],v[2]}, {v[3],v[4],v[5]}, off, before, after) { continue }
		data: [12]byte
		irradiance.sample(&data, v, off)
		end := (i+1)*36
		if !slice.equal(vertices[end-12+start:end], data[start:]) {
			patches[n] = {end, data}
			n += 1
		}
	}
	return n
}
