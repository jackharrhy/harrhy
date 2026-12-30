package source

import "../../core/kv3"

Edit :: struct {
	index: int,
	span:  kv3.Span,
}

// Compare with our retained source. A drag may refer to an earlier
// revision, so neither the ordinal nor the surrounding bytes are trusted.
locate :: proc(old, next: string, spans: []kv3.Span) -> (Edit, bool) {
	first := 0
	n := min(len(old), len(next))
	for n-first >= 128 && old[first:first+128] == next[first:first+128] { first += 128 }
	for first < n && old[first] == next[first] { first += 1 }
	if first == n { return {}, false }
	lo, hi := 0, len(spans)
	for lo < hi {
		mid := lo+(hi-lo)/2
		if spans[mid].end <= first { lo = mid+1 } else { hi = mid }
	}
	if lo == len(spans) { return {}, false }
	s := spans[lo]
	if s.start < 0 || first <= s.start || s.end > len(old) { return {}, false }
	end := len(next)-(len(old)-s.end)
	if end <= first || next[end:] != old[s.end:] { return {}, false }
	return {lo, {s.start, end}}, true
}

// Called only after parsing, validating and measuring the replacement.
// Later spans lie entirely within the identical suffix proven by locate.
commit :: proc(spans: []kv3.Span, edit: Edit) {
	shift := edit.span.end-spans[edit.index].end
	if shift == 0 { return }
	spans[edit.index] = edit.span
	for &s in spans[edit.index+1:] {
		s.start += shift
		s.end += shift
	}
}

separator :: proc(c: byte) -> bool {
	return c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == ','
}

// Both lists have been parsed and validated. Prove that deleting exactly
// one object plus its separators restores the other source byte for byte.
// This also checks the surrounding root, generator definitions and sky.
inserted :: proc(short, long: string, a, b: []kv3.Span) -> int {
	if len(b) != len(a)+1 || len(long) <= len(short) { return -1 }
	i := 0
	for i < len(a) && a[i] == b[i] && a[i].start >= 0 && a[i].end >= a[i].start && a[i].end <= len(short) &&
	    short[a[i].start:a[i].end] == long[b[i].start:b[i].end] { i += 1 }
	span := b[i]
	extra := len(long)-len(short)
	if span.start < 0 || span.end <= span.start || span.end > len(long) || span.end-span.start > extra { return -1 }
	lo, hi := span.start, span.end
	for lo > 0 && separator(long[lo-1]) { lo -= 1 }
	for hi < len(long) && separator(long[hi]) { hi += 1 }
	if lo+extra > hi || long[:lo] != short[:lo] || long[hi:] != short[hi-extra:] { return -1 }
	for j in lo..<hi-extra { if !separator(short[j]) { return -1 } }
	return i
}
