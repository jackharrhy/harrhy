// The graph borrows the packed image for the duration of this single-file probe.
package main

import "base:runtime"
import "core:mem/virtual"
import "core:c/libc"
import tracker "../../../../core/media/tracker"
import media "../../../../core/media"
import song "../../../../shared/song"

graph: song.Graph
arena: virtual.Arena
live: song.Live
scopes: song.Scopes
next_draw: u64

@(export)
bench_open :: proc "c"(src: [^]byte, size: int, xm: i32) -> i32 {
	context = runtime.default_context()
	context.allocator = virtual.arena_allocator(&arena)
	context.temp_allocator = context.allocator
	use_xmp := xm != 0 && libc.getenv("REPLAY_IMPORT_XMP") != nil
	asset := tracker.pack(src[:size]) if use_xmp else media.pack(src[:size], "xm" if xm != 0 else "xrns", "", .Pcm16)
	if asset.err != "" || song.prepare(&graph, asset.data) != "" {
		return 0
	}
	if libc.getenv("REPLAY_LIVE") != nil { graph.live = &live; song.attach_scopes(&live, &scopes) }
	song.play(&graph)
	return 1
}

@(export)
bench_render :: proc "c"(dst: [^]song.Stereo) -> i32 {
	context = runtime.default_context()
	song.render(&graph, dst[:128])
	if graph.live != nil && graph.frame >= next_draw {
		song.acquire_scopes(&scopes)
		next_draw += 48000 / 30
	}
	return i32(graph.playing)
}
