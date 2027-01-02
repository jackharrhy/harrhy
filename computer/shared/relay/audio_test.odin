#+build !freestanding
package relay

import "core:testing"

@(test)
subscriber_clocks :: proc(t: ^testing.T) {
    testing.expect_value(t, limit(AUDIO,live_audio(true))*LIVE_FRAMES, limit(AUDIO,PCM)*960)
    slow, fast: Audio_Packet
    chunk: [LIVE_FRAMES*2]i16le
    for i in 0..<24 {
        for &v in chunk {v = i16le(i*257)}
        immediate := assemble(&fast, live_audio(true), chunk[:])
        testing.expect(t, len(immediate) == LIVE_BYTES && immediate[0] == byte(i))
        full := assemble(&slow, PCM, chunk[:])
        if i%8 != 7 {
            testing.expect(t, len(full) == 0)
        } else {
            testing.expect(t, len(full) == BLOCK)
            for v, j in full {testing.expect(t, v == byte(i-7+j/LIVE_BYTES))}
        }
    }
    testing.expect(t, !fits(AUDIO, AUDIO_ANY, BLOCK))
    testing.expect(t, !fits(AUDIO, {}, 0))
}

@(test)
audio_cable :: proc(t: ^testing.T) {
    for send in ([2]u32le{50, 400}) {
        for receive in ([2]u32le{50, 400}) {
            for a in ([3]u32le{1, OPUS, 1 | OPUS}) {
                for b in ([3]u32le{1, OPUS, 1 | OPUS}) {
                    source := Endpoint{OFFER, AUDIO, {48000, 2, send, a}}
                    sink := Endpoint{REQUEST, AUDIO, {48000, 2, receive, b}}
                    p := negotiate(source, sink)
                    if a & b == 0 {
                        testing.expect_value(t, p, Profile{})
                        continue
                    }
                    hz := min(send, receive)
                    format: u32le = OPUS if a & b & OPUS != 0 else 1
                    testing.expect_value(t, p, Profile{48000, 2, hz, format})
                    bytes := 4 * 48000 / int(hz) if format == 1 else MAX_OPUS
                    testing.expect(t, fits(AUDIO, p, bytes))
                    testing.expect(t, !fits(AUDIO, p, bytes + 1))
                    testing.expect(t, !fits(AUDIO, p, 0))
                    if format == 1 {testing.expect(t, !fits(AUDIO, p, bytes - 1))}
                    if hz == 400 {testing.expect(t, !movie_source(AUDIO, p))}
                }
            }
        }
    }
    for rate in ([4]u32le{0, 49, 375, 401}) {
        testing.expect(t, !valid(AUDIO, {48000, 2, rate, 33}))
    }
}
