package tests

import "core:testing"
import s "computer:signal"

@(test)
note_frames :: proc(t: ^testing.T) {
    for k in 0..<128 {
        for attack in ([2]bool{true, false}) {
            v := s.note(k, 0.8, attack)
            testing.expect(t, v.x == f32(k + 1) * (-1 if attack else 1))
            key, velocity, hit := s.read_note(v)
            testing.expect(t, key == k && velocity == 0.8 && hit == attack)
        }
    }
    testing.expect(t, s.note(0, 2, true) == s.Stereo{-1, 1})
    testing.expect(t, s.note(128, 1, true) == s.Stereo{})
    testing.expect(t, s.note(60, 0, true) == s.Stereo{})
    for sample in ([?]s.Stereo{{}, {0, 1}, {129, 1}, {-61, 0}, {61, 2}}) {
        key, velocity, hit := s.read_note(sample)
        testing.expect(t, key == -1 && velocity == 0 && !hit)
    }
}

@(test)
step_frames :: proc(t: ^testing.T) {
    for i in ([?]int{0, 1, 16_777_215}) {
        index, phase, running := s.step(s.clock(i, 0.75))
        testing.expect(t, running && index == i && phase == 0.75)
    }
    for sample in ([?]s.Stereo{{}, {1, 1}, {1, -0.5}, {16_777_218, 0}}) {
        _, _, running := s.step(sample)
        testing.expect(t, !running)
    }
}
