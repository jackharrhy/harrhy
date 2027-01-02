package relay

import "core:mem"

// Rate is the fastest supported packet clock, independent of the chip clock.
LIVE_HZ :: 400
LIVE_FRAMES :: 48000 / LIVE_HZ
LIVE_BYTES :: LIVE_FRAMES * 4

live_audio :: proc(opus: bool, short := true) -> Profile {
    p := AUDIO_ANY if opus else PCM
    if short {p.hz = LIVE_HZ}
    return p
}

audio_frames :: proc(p: Profile) -> int {
    if p.w != 48000 || p.h != 2 {return 0}
    if p.hz == LIVE_HZ {return LIVE_FRAMES}
    if p.hz == 50 {return 960}
    return 0
}

// An offer may advertise several codecs. A grant must name exactly one.
audio_grant :: proc(p: Profile, allow_timed := false) -> bool {
    if p == TIMED_OPUS {return allow_timed}
    return audio_frames(p) != 0 && (p.formats == 1 || p.formats == OPUS)
}

audio_offer :: proc(p: Profile) -> bool {
    return audio_frames(p) != 0 && (p.formats == 1 || p.formats == OPUS || p.formats == 1 | OPUS)
}

// A grant starts empty. Coalesce short mixer slices only for slower listeners.
Audio_Packet :: struct {
    samples: [BLOCK]byte,
    used: int,
}

assemble :: proc(q: ^Audio_Packet, p: Profile, stereo: []i16le) -> []byte {
    slice := mem.slice_to_bytes(stereo)
    size := 4 * audio_frames(p)
    if len(slice) != LIVE_BYTES || size == 0 {return nil}
    if size == LIVE_BYTES {return slice}
    copy(q.samples[q.used:], slice)
    q.used += len(slice)
    if q.used < size {return nil}
    q.used = 0
    return q.samples[:size]
}
