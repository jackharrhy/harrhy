// Single authoring transaction for the editor and the cartridge builder.
// A failed edit releases its speculative inputs without replacing the last
// published scene. A history entry only needs a reference to its snapshot.
package author

import "base:runtime"
import "core:strings"
import "../../core/janet"
import "../../core/kv3"
import "../compiler"
import "../source"

Settings :: struct {
	scripts: janet.Limits,
	texture: int,
}
Session :: struct {
	revision: ^Revision,
	inputs: ^Snapshot,
	change: compiler.Change,
}
Transaction :: struct {
	roots: Roots,
	settings: Settings,
	storage: runtime.Allocator,
	inputs,previous: ^Snapshot,
}

destroy :: proc(session: ^Session) {
	compiler.destroy(session.revision)
	release(session.inputs)
	session^ = {}
}

when ODIN_OS == .Windows {
    foreign import abi "system:computer_core_c89.lib"
} else {
    foreign import abi "system:computer_core_c89"
}
@(private, default_calling_convention="c")
foreign abi {
	fb_kv3_measure :: proc(src: rawptr, n: u32, data: rawptr, size: u32) -> i32 ---
}

// The editable cart still reads the SDK's KV3 tree. Size its scratch
// from the actual input and reject edits its reader would refuse.
measure :: proc(text: string) -> (int,string) {
	for n := max(1,len(text)); n <= int(max(i32)); n *= 2 {
		storage := make([]u64, (n+7)/8)
		used := fb_kv3_measure(raw_data(text),u32(len(text)),raw_data(storage),u32(n))
		delete(storage)
		if used > 0 { return int(used)+8,"" }
		if used != -1 { return 0,"SDK KV3 rejected editable world" }
	}
	return 0,"world tree exceeds SDK address space"
}

build :: proc(text: string, roots: Roots, settings: Settings, input: ^compiler.Input,
              previous: Session, storage: runtime.Allocator) -> (out: compiler.Output, next: Session) {
	tx := Transaction{roots, settings, storage, compiler.create(Inputs,storage), previous.inputs}
	defer { if next.revision == nil { release(tx.inputs) } }
	prior: ^Revision
	if input.preview && previous.revision != nil && previous.revision.value.index.reusable &&
	   current(previous.inputs, roots) { prior = previous.revision }
	plan, issue := compiler.read(text,input.preview,prior,{&tx,expand})
	if issue != "" { return {err=strings.clone(issue)},{} }
	if input.preview {
		if _, err := measure(plan.measure); err != "" { return {err=err},{} }
	}
	if plan.change.kind != .Full {
		release(tx.inputs)
		tx.inputs = compiler.share(previous.inputs)
	}
	out, next.revision = compile(&tx, &plan, input, previous.revision)
	if next.revision != nil {
		next.change = plan.change
		next.inputs = tx.inputs
	}
	return
}

expand_one :: proc(roots: Roots, settings: Settings, parent, def: kv3.Document) -> ([]kv3.Document, string) {
	tx := Transaction{roots=roots, settings=settings, storage=context.allocator, inputs=compiler.create(Inputs,context.allocator)}
	defer release(tx.inputs)
	children,err := expand(&tx,parent,def)
	if err != "" { return nil,err }
	out := make([]kv3.Document,len(children))
	for child,i in children {
		out[i] = source.snapshot(child)
	}
	return out,""
}
