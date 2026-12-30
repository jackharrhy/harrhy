package device_audio

// A tick stages the focused pane's samples in a reusable circular buffer.
// Preserve the newest complete stereo frames if a producer outruns the clock.
// The host takes its device lock only when publishing the completed tick.
Pending :: struct { start, count: int }

append_chunk :: proc "contextless"(q: ^Pending, storage, input: []f32, channels: u32) -> u32 {
	peak: f32
	for s in input { peak = max(peak, abs(signal(s))) }
	level := u32(peak*1000+0.5)
	if len(storage) < 2 || channels < 1 || channels > 2 { return level }
	capacity := len(storage) &~ 1
	frames := len(input)/int(channels)
	n := min(frames, capacity/2)*2
	if n == 0 { return level }
	end := (q.start+q.count)%capacity
	at := (frames-n/2)*int(channels)
	first := min(n, capacity-end)
	if channels == 2 {
		copy(storage[end:end+first], input[at:at+first])
		copy(storage[:n-first], input[at+first:at+n])
	} else {
		dst := end
		for s in input[at:] {
			storage[dst], storage[dst+1] = s, s
			dst += 2
			if dst == capacity { dst = 0 }
		}
	}
	q.count += n
	if q.count > capacity {
		q.start = (end+n)%capacity
		q.count = capacity
	}
	return level
}
