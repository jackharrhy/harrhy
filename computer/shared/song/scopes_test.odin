#+build !freestanding
package playback

import "core:testing"

@(test)
scope_page_ownership :: proc(t: ^testing.T) {
	l: Live
	s: Scopes
	attach_scopes(&l, &s)
	for page in 1..=12 {
		old := s.reader
		s.pages[s.writer][0][0] = f32(page)
		advance_scopes(&s, 130)
		if page == 1 {
			acquire_scopes(&s)
			testing.expect(t, s.reader == old)
		}
		s.pages[s.writer][1][SCOPE_FRAMES-1] = -f32(page)
		advance_scopes(&s, SCOPE_FRAMES-130)
		// Host paused for five pages. Its last observation is still valid.
		testing.expect(t, s.reader != s.writer && s.pages[s.reader][0][0] == f32((page-1)/6*6))
		if page%6 == 0 {
			acquire_scopes(&s)
			testing.expect(t, s.pages[s.reader][0][0] == f32(page))
			testing.expect(t, s.pages[s.reader][1][SCOPE_FRAMES-1] == -f32(page))
			current := s.reader
			acquire_scopes(&s)
			testing.expect(t, s.reader == current)
		}
	}
}

@(test)
mix_span_matches_scalar :: proc(t: ^testing.T) {
	pcm := []i16{-2,7,5,-4,11,2,6,7}
	for loop in Loop {
		for step in ([]f64{0.125,1,1.375,13.5}) {
			for muted in ([]bool{false,true}) {
				v := Voice{pcm=pcm, step=step, loop=loop, start=2, stop=7, segment=1024, amplitude={0.25,0.5}}
				ref := v
				trace: [SCOPE_FRAMES]f32
				for &x in trace { x = 100 }
				out: [201]Stereo
				mix_span(&v, out[:], 0.75, muted, &trace, 43)
				for frame,i in out {
					value := sample(&ref, true)*0.75
					testing.expect(t, trace[43+i] == (value.x+value.y)*0.5)
					testing.expect(t, frame == (Stereo{} if muted else value))
				}
				testing.expect(t, trace[42] == 100 && trace[244] == 100)
				testing.expect(t, v.position == ref.position && v.dead == ref.dead && v.age == ref.age)
			}
		}
	}
}

// Pulls cross both ends of short loops. Alternate live gain, amplitude and
// mute changes, including an inaudible pull immediately before audibility returns.
@(test)
silent_runs_keep_phase :: proc(t: ^testing.T) {
	pcm := []i16{-18, 7, 32767, -32768, 12, 2, 6, 7}
	for loop in Loop {
		for stop in ([]int{3, 4, 8}) {
			for step in ([]f64{0.001, 0.3125, 0.987654321, 1, 2.8125, 19.7}) {
				for capture in ([]bool{false,true}) {
					v := Voice{pcm=pcm, step=step, loop=loop, start=2, stop=stop, segment=4096, position=f64(stop)-0.5}
					ref := v
					for n,block in ([]int{1, 37, 128, 241, 3, 65, 13}) {
						muted := block == 1
						gain := f32(0) if block == 3 else (f32(1) if block%2 == 0 else f32(0.75))
						v.amplitude = Stereo{} if block == 5 else Stereo{0.25, 0.5}
						ref.amplitude = v.amplitude
						out: [241]Stereo
						storage: [SCOPE_FRAMES]f32
						for &x in storage { x = 101 }
						for &frame in out { frame = {0.25,-0.25} }
						trace := &storage if capture else nil
						mix_span(&v, out[:n], gain, muted, trace, 4)
						for frame,i in out[:n] {
							value := sample(&ref, true)*gain
							want := Stereo{0.25,-0.25}
							if !muted { want += value }
							if frame != want { testing.fail_now(t, "mix changed after a silent span") }
							if capture && storage[i+4] != (value.x+value.y)*0.5 { testing.fail_now(t, "scope mismatch") }
						}
						testing.expect(t, storage[3] == 101 && storage[4+n] == 101)
						testing.expect(t, v.position == ref.position && v.age == ref.age && v.segment == ref.segment && v.dead == ref.dead)
					}
				}
			}
		}
	}
}
