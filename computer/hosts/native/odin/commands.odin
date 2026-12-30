package host

import "base:runtime"
import "graphics"
import "core:strings"

@(export)
fb_native_compile :: proc "c"(memory: []byte, staging, directory, caps, prepared, count: u32, parent: bool, trace: ^graphics.Trace, tick: u32, out: ^graphics.Submission, err: ^string) -> ^graphics.Recording {
    context = runtime.default_context()
    r, failure := new(graphics.Recording)
    if failure != nil {
        err^ = "native recording allocation failed"
        return nil
    }
    err^ = graphics.committed(r,memory,staging,directory,caps,prepared,count,parent,trace,tick,out)
    if err^ != "" {
        free(r)
        return nil
    }
    return r
}

@(export)
fb_native_retire :: proc "c"(r: ^graphics.Recording) {
    context = runtime.default_context()
    graphics.release(r)
    free(r)
}

@(export)
fb_native_mesh :: proc "c"(id, nv, ni: u32, v, i: []byte, err: ^string) {
	context = runtime.default_context()
	err^ = graphics.mesh(id, nv, ni, v, i)
}

@(export)
fb_native_instances :: proc "c"(id, count: u32, b: []byte, err: ^string) {
	context = runtime.default_context()
	err^ = graphics.instances(id, count, b)
}

@(export)
fb_native_camera :: proc "c"(v: ^[9]f32, err: ^string) {
	context = runtime.default_context()
	err^ = graphics.camera(v^)
}

@(export)
fb_native_link :: proc "c"(src: [^]byte, n: int, inputs: u32, stage: u32,
                            user: rawptr, put: proc "c"(rawptr,[^]byte,int)) -> bool {
    context = runtime.default_context()
    b,err := strings.builder_make(0,n+8192)
    if err!=nil { return false }
    defer strings.builder_destroy(&b)
    spec,ok := graphics.link(&b,string(src[:n]),inputs)
    if !ok || u32(spec.stage)!=stage { return false }
    text := strings.to_string(b)
    put(user,raw_data(text),len(text))
    return true
}
