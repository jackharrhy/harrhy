package main

import "core:fmt"
import "core:mem/virtual"
import "core:os"
import "core:strings"
import "../../core/media"
import pattern "../../sdk/odin/pattern"
import playback "../../shared/song"
import "../../core/media/song"
import "../../core/media/tracker"
import "../../core/media/wave"

// Opt in on native asset builders with a pinned libxmp archive. The default
// portable build has no C tracker dependency.
USE_XMP :: tracker.ENABLED

main :: proc() {
	args := os.args
	if len(args) == 3 && args[1] == "--check" {
		data, err := os.read_entire_file(args[2], context.allocator)
		if err != nil { fmt.eprintln(args[2], err); os.exit(1) }
		defer delete(data)
		if issue := playback.validate(data); issue != "" { fmt.eprintln(args[2], issue); os.exit(1) }
		return
	}
	if len(args) < 3 || len(args) > 4 || len(args) == 4 && args[3] != "--compact" {
		when USE_XMP { fmt.eprintln("Native module import enabled. Use song INPUT.mod OUTPUT.fsng for a sample-based module.") }
		fmt.eprintln("usage: song INPUT.xrns|INPUT.xm OUTPUT.fsng [--compact] or song INPUT.xrns|INPUT.xm OUTPUT.pat1 or song --check INPUT.fsng")
		os.exit(2)
	}
	arena: virtual.Arena
	defer virtual.arena_destroy(&arena)
	context.allocator = virtual.arena_allocator(&arena)
	context.temp_allocator = context.allocator

	src, dst := args[1], args[2]
	ext := strings.to_lower(os.ext(src))
	out_ext:=strings.to_lower(os.ext(dst))
	use_module := USE_XMP && out_ext == ".fsng" && ext != ".xrns" && ext != ".wav"
	if (!use_module && ext != ".xrns" && ext != ".xm") || (out_ext != ".fsng" && out_ext != ".pat1") {
		fmt.eprintln("expected .xrns or .xm input and .fsng or .pat1 output")
		os.exit(2)
	}
	data, err := os.read_entire_file(src, context.allocator)
	if err != nil { fmt.eprintln(src, err); os.exit(1) }
	if out_ext==".pat1" {
		if len(args)!=3 {fmt.eprintln("--compact is for .fsng");os.exit(2)}
		buf:[pattern.MAX_BYTES]u8
		size,issue:=media.extract_pattern(data,ext[1:],os.stem(src),buf[:])
		if issue!="" {fmt.eprintln(issue);os.exit(1)}
		out,open_err:=os.open(dst,os.O_WRONLY|os.O_CREATE|os.O_EXCL,{.Read_User,.Write_User})
		if open_err!=nil {fmt.eprintln(dst,open_err);os.exit(1)}
		n,write_err:=os.write(out,buf[:size])
		close_err:=os.close(out)
		if n!=size || write_err!=nil || close_err!=nil {fmt.eprintln("Incomplete pattern",dst);os.exit(1)}
		fmt.println(dst,n,"bytes of pitched events, 4-bit levels and instrument IDs. Sample and DSP data stay in the source.")
		return
	}
	mode: wave.Mode = .Auto if len(args) == 4 else .Pcm16
	p: song.Packed
	when USE_XMP {
		if use_module { p = tracker.pack(data, mode) }
	}
	if !use_module {
		p = media.pack(data, ext[1:], os.stem(src), mode)
	}
	if p.err != "" { fmt.eprintln(src, p.err); os.exit(1) }
	for warning in p.stats.warnings { fmt.eprintln("warning", warning) }
	h, issue := song.inspect(p.data)
	if issue != "" { fmt.eprintln(issue); os.exit(1) }
	out, open_err := os.open(dst, os.O_WRONLY | os.O_CREATE | os.O_EXCL, {.Read_User, .Write_User})
	if open_err != nil { fmt.eprintln(dst, open_err); os.exit(1) }
	n, write_err := os.write(out, p.data)
	close_err := os.close(out)
	if n != len(p.data) || write_err != nil || close_err != nil {
		fmt.eprintln("incomplete song output", dst, n, write_err, close_err)
		os.exit(1)
	}
	fmt.println(dst, n, "bytes,", h.tracks, "tracks,", h.counts[.Cells], "cells,",
	            p.stats.unique, "unique waveforms,", p.stats.wavebank, "bank bytes", p.stats.codecs)
}
