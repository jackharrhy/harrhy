package song

// Collect diagnostics while source-level information still exists. A repeated
// unsupported feature should not flood the CLI for every cell on a long track.
warn :: proc(s: ^Song, message: string) {
	for item in s.warnings { if item == message { return } }
	append(&s.warnings,message)
}
