package main

import "core:math"
import "core:testing"
import "../../sdk/odin/pattern"
import "../../sdk/odin/theme"

@(private)
relative_luminance :: proc(rgba: u32) -> f64 {
    linear :: proc(c: u32) -> f64 {
        v := f64(c & 255) / 255
        return v / 12.92 if v <= 0.04045 else math.pow((v + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * linear(rgba) + 0.7152 * linear(rgba >> 8) + 0.0722 * linear(rgba >> 16)
}

@(test)
tracker_theme :: proc(t: ^testing.T) {
    for dark in ([2]bool{true, false}) {
        bytes: [320]u8
        mounted: theme.Theme
        testing.expect(t, theme.preset(dark, bytes[:]) && theme.apply_theme(&mounted, bytes[:]))
        s := pattern.grid_style(&mounted)
        if dark {
            desktop: pattern.Grid_Style
            st_palette(&desktop)
            testing.expect(t, desktop == s)
        }
        // Fields keep their own ink when playback crosses the selected row.
        for bg in ([5]u32{s.paper, s.header, s.beat, s.selection, s.playing}) {
            for colors in ([][]u32{s.fields[:], s.buses[:], {s.ink, s.dim, s.playhead, s.focus}}) {
                for fg in colors {
                    a, b := relative_luminance(bg), relative_luminance(fg)
                    testing.expect(t, (max(a,b) + 0.05) / (min(a,b) + 0.05) >= 4.5)
                }
            }
        }
    }
}
