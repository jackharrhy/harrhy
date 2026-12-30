package janet

import "base:runtime"
import "core:fmt"
import "core:strings"
import "../kv3"

Limits :: struct { memory: int, instructions: u64 }
Host :: struct {
	user: rawptr,
	call: proc(user: rawptr, id: int, args: []Value) -> (Value, string),
}
Machine :: struct {
	slot, saved: rawptr,
	host: Host,
	limits: Limits,
	caller: runtime.Context,
}

// The callback is synchronous. No VM handles or borrowed Janet strings
// survive the call into the managed runtime.
@(private)
dispatch :: proc "c"(user: rawptr, id: u32, n: i32, argv: [^]Value, out: ^Value, msg: [^]byte, capacity: int) -> i32 {
	m := cast(^Machine)user
	context = m.caller
	args := argv[:n]
	err: string
	switch id {
	case 0:
		if n == 0 || val_type(args[0]) not_in (bit_set[Kind]{.String,.Keyword,.Symbol}) {
			err = "kv3/parse expects a string"
		} else {
			d, problem := kv3.parse(text(args[0]))
			if problem.line != 0 { err = problem.message }
			else { out^ = encode(d) }
		}
	case 1:
		if n == 0 { err = "kv3/format expects a value"; break }
		doc, issue := decode(args[:1], false, m.limits.memory/size_of(kv3.Node))
		err = issue
		if err == "" { out^ = str(kv3.format(doc)) }
	case:
		if m.host.call == nil { err = "missing host binding" }
		else { out^, err = m.host.call(m.host.user, int(id)-2, args) }
	}
	if err == "" { return 0 }
	if capacity > 0 { msg[copy(msg[:capacity-1], transmute([]byte)err)] = 0 }
	return 1
}

@(private)
failure :: proc(buf: []byte) -> string {
	if buf[0] == 0 { return "Janet execution failed" }
	return strings.clone(string(cstring(raw_data(buf))))
}

// Open and close in LIFO order on the same thread. Each call gets its own
// memory and instruction accounting, including nested generator invocations.
open :: proc(m: ^Machine, limits: Limits, host: Host, names: []string) -> string {
	m^ = {host=host, caller=context, limits=limits}
	m.slot = vm_create(limits.memory, m, dispatch)
	if m.slot == nil { return "cannot create Janet VM" }
	m.saved = vm_enter(m.slot)
	if m.saved == nil { close(m); return "cannot enter Janet VM" }
	vm_set_mem_limit(0)
	b: strings.Builder
	for name, i in ([2]string{"kv3/parse","kv3/format"}) {
		fmt.sbprintf(&b, "(def %s (fn [& xs] (__fbag-dispatch %d ;xs)))\n", name, i)
	}
	for name, i in names {
		fmt.sbprintf(&b, "(def %s (fn [& xs] (__fbag-dispatch %d ;xs)))\n", name, i+2)
	}
	strings.write_string(&b, #load("prelude.janet", string))
	if err := eval(m, strings.to_string(b), "<prelude>", 0); err != "" { close(m); return err }
	vm_set_mem_limit(limits.memory)
	return ""
}

close :: proc(m: ^Machine) {
	if m.saved != nil { vm_set_gas(0,0); vm_leave(m.slot, m.saved) }
	if m.slot != nil { vm_destroy(m.slot) }
	m^ = {}
}

eval :: proc(m: ^Machine, src: string, name: cstring, gas: u64) -> string {
	if len(src) > int(max(i32)) { return "Janet source exceeds VM address range" }
	vm_set_gas(gas, u8(gas > 0))
	defer vm_set_gas(0,0)
	buf: [1024]byte
	out: Value
	if vm_eval_bytes(m.slot,raw_data(src),i32(len(src)),name,&out,raw_data(buf[:]),len(buf)) != 0 { return failure(buf[:]) }
	return ""
}

call :: proc(m: ^Machine, name: cstring, args: []Value) -> (Value, string) {
	vm_set_gas(m.limits.instructions, u8(m.limits.instructions > 0))
	defer vm_set_gas(0,0)
	for arg in args { val_gcroot(arg) }
	defer { for arg in args { val_gcunroot(arg) } }
	buf: [1024]byte
	out: Value
	rc := vm_call_fn(m.slot,name,i32(len(args)),raw_data(args),&out,raw_data(buf[:]),len(buf))
	if rc == -1 { return {},fmt.aprintf("missing Janet hook %s", name) }
	if rc != 0 { return {},failure(buf[:]) }
	return out, ""
}
