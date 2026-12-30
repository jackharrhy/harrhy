package native

import "base:runtime"
import font ".."

@(export)
fb_bake_font :: proc "c"(src: []byte, dst: []byte, err: ^string) -> int {
	context = runtime.default_context()
	data,why := font.bake(src,dst)
	err^ = why
	return len(data)
}
