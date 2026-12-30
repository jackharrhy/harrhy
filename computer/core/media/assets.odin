// Offline asset compilation uses a caller-owned arena. Outputs borrow that arena.
package media

import "core:fmt"
import "song"
import "wave"
import "xrns"

pack :: proc(data: []byte, ext, stem: string, mode: wave.Mode) -> song.Packed {
	s: song.Song
	err: string
	switch ext {
	case "wav":
		if mode != .Auto && mode != .Qoa { return {err="WAV requires --codec qoa or auto"} }
		pcm,why := wave.wav(data)
		if why != "" { return {err=why} }
		bytes := wave.qoa(pcm.samples, pcm.rate, 1)
		if len(bytes) == 0 { return {err="WAV sample length or rate exceeds QOA format"} }
		return {data=bytes}
	case "xm": s,err = song.read_xm(data)
	case "xrns": s,err = xrns.read(data,stem)
	case: return {err=fmt.aprintf("unsupported song extension '%s' (expected xm or xrns)",ext)}
	}
	if err != "" { return {err=err} }
	packed := song.pack(&s,mode)
	if packed.err == "" { _,packed.err = song.inspect(packed.data) }
	return packed
}
