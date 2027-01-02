package main

import (
	"math"
	"unicode"
	"unicode/utf8"
)

// A binary32 with all exponent bits set is a NaN or infinity.
func finiteWords(b []byte) bool {
	for len(b) > 0 {
		if le.Uint32(b)&0x7f800000 == 0x7f800000 {
			return false
		}
		b = b[4:]
	}
	return true
}

func payloadValid(tag uint16, p []byte) bool {
	switch tag {
	case 2:
		if len(p) == 0 || len(p) > 64 || !utf8.Valid(p) {
			return false
		}
		for _, r := range string(p) {
			if unicode.IsControl(r) {
				return false
			}
		}
		return true
	case 3:
		return len(p) == 32 && finiteWords(p[:24]) && le.Uint32(p[28:]) <= 4
	default:
		return false
	}
}

func tickNumber(b []byte) (uint32, status) {
	if len(b) < 72 {
		return 0, invalid
	}
	number, duration := le.Uint32(b), le.Uint32(b[12:])
	if duration < 1 || duration > 30 || le.Uint32(b[16:]) != 1 || number != le.Uint32(b[28:]) || !finiteWords(b[56:72]) {
		return 0, invalid
	}
	for _, at := range [...]int{8, 20, 24, 32, 36} {
		if le.Uint32(b[at:]) != 0 {
			return 0, invalid
		}
	}
	if len(b) == 72 {
		return number, ok
	}
	if len(b) < 80 || len(b) > 80+15360 || le.Uint32(b[72:]) != uint32(len(b)-80) {
		return 0, invalid
	}
	lastTime := (duration*1_000_000 + 299) / 300
	var previous uint32
	for b = b[80:]; len(b) > 0; {
		if len(b) < 16 || le.Uint16(b[2:]) != 0 || le.Uint32(b[8:]) > lastTime {
			return 0, invalid
		}
		seq, n := le.Uint32(b[12:]), le.Uint32(b[4:])
		if seq == 0 || (previous != 0 && (seq == previous || seq-previous > math.MaxInt32)) {
			return 0, invalid
		}
		previous = seq
		// Bound n before rounding to the next 16-byte boundary.
		if n > uint32(len(b)-16) {
			return 0, invalid
		}
		padded := (16 + n + 15) &^ 15
		if padded > uint32(len(b)) || !payloadValid(le.Uint16(b), b[16:16+n]) {
			return 0, invalid
		}
		for _, pad := range b[16+n : padded] {
			if pad != 0 {
				return 0, invalid
			}
		}
		b = b[padded:]
	}
	return number, ok
}

type direction uint32
type streamKind uint32

const (
	offer   direction  = 1
	request direction  = 2
	image   streamKind = 0
	audio   streamKind = 1
	pcm     uint32     = 1
	opus    uint32     = 32
)

type profile struct{ width, height, rate, formats uint32 }
type endpoint struct {
	direction direction
	kind      streamKind
	profile
}

func (p profile) liveStereo() bool {
	return p.width == 48000 && p.height == 2 && (p.rate == 50 || p.rate == 400) && p.formats&^(pcm|opus) == 0 && p.formats != 0
}

func negotiate(a, b endpoint) (profile, status) {
	if a.direction == offer && b.direction == request && a.kind == image && b.kind == image {
		return imageProfile(a.profile, b.profile)
	}
	if a.direction != offer || b.direction != request || a.kind != audio || b.kind != a.kind ||
		!a.liveStereo() || !b.liveStereo() {
		return profile{}, unsupported
	}
	common := a.formats & b.formats
	if common == 0 {
		return profile{}, unsupported
	}
	if common&opus != 0 {
		common = opus
	}
	return profile{a.width, a.height, min(a.rate, b.rate), common}, ok
}

// The reference host can deliver raster images. No visualizer plan is installed.
func imageProfile(src, dst profile) (profile, status) {
	const pixels, video, fixed = 1, 2, 16
	for _, p := range []profile{src, dst} {
		if p.width == 0 || p.height == 0 || p.rate == 0 || p.formats&3 == 0 || p.formats&^31 != 0 {
			return profile{}, unsupported
		}
	}
	w, h := uint64(src.width), uint64(src.height)
	if dst.formats&fixed != 0 || src.formats&fixed != 0 && (src.formats != fixed|video || src.width > dst.width || src.height > dst.height) {
		return profile{}, unsupported
	}
	if w > uint64(dst.width) || h > uint64(dst.height) {
		if w*uint64(dst.height) > h*uint64(dst.width) {
			h = h * uint64(dst.width) / w
			w = uint64(dst.width)
		} else {
			w = w * uint64(dst.height) / h
			h = uint64(dst.height)
		}
	}
	common := src.formats & dst.formats
	p := profile{uint32(w), uint32(h), min(src.rate, dst.rate), 0}
	if common&video != 0 && w >= 2 && h >= 2 && w%2 == 0 && h%2 == 0 {
		p.formats = video
		return p, ok
	}
	if common&pixels != 0 && w > 0 && h > 0 {
		p.formats = pixels
		return p, ok
	}
	return profile{}, unsupported
}
