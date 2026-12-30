package tests

import "core:testing"
import v "computer:vector"

@(test)
scanout_clips_each_row :: proc(t: ^testing.T) {
    pixels: [14]u8
    s := v.Scanout{pixels[1:13], 4, 3}
    v.paint(s, {-2, -1, 5, 3}, 3)
    v.paint(s, {2, 1, 5, 4}, 7)
    v.paint(s, {4, 0, 4, 3}, 5)
    v.paint(s, {0, 0, 4, 3}, 26)
    v.paint({s.pixels[:11], 4, 3}, {0, 0, 4, 3}, 1)
    testing.expect(t, pixels == [14]u8{0, 3,3,3,0, 3,3,7,7, 0,0,7,7, 0})
}
