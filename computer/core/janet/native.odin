// The managed Janet shim keeps its value representation and GC private.
package janet

Value :: struct { raw: [2]u64 }
Kind :: enum i32 { Nil, Bool, Number, String, Keyword, Symbol, Buffer, Array, Tuple, Table, Struct, Other }
Callback :: proc "c"(user: rawptr, id: u32, n: i32, args: [^]Value, out: ^Value, msg: [^]byte, cap: int) -> i32

when ODIN_OS == .Windows {
    foreign import lib "system:computer_janet_c.lib"
} else {
    foreign import lib "system:computer_janet_c"
}
@(default_calling_convention="c", link_prefix="fbag_")
foreign lib {
	vm_create :: proc(bytes: int, user: rawptr, call: Callback) -> rawptr ---
	vm_destroy :: proc(slot: rawptr) ---
	vm_enter :: proc(slot: rawptr) -> rawptr ---
	vm_leave :: proc(slot, saved: rawptr) ---
	vm_set_gas :: proc(gas: u64, enabled: u8) ---
	vm_set_mem_limit :: proc(limit: int) ---
	vm_eval_bytes :: proc(slot: rawptr, src: [^]byte, n: i32, name: cstring, out: ^Value, msg: [^]byte, size: int) -> i32 ---
	vm_call_fn :: proc(slot: rawptr, name: cstring, n: i32, args: [^]Value, out: ^Value, msg: [^]byte, size: int) -> i32 ---

	val_nil :: proc() -> Value ---
	val_bool :: proc(b: i32) -> Value ---
	val_number :: proc(n: f64) -> Value ---
	val_string :: proc(src: [^]byte, n: i32) -> Value ---
	val_keyword :: proc(src: [^]byte, n: i32) -> Value ---
	val_array_new :: proc(n: i32) -> Value ---
	val_array_push :: proc(a, v: Value) ---
	val_table_new :: proc(n: i32) -> Value ---
	val_table_put :: proc(t, k, v: Value) ---
	val_gcroot :: proc(v: Value) ---
	val_gcunroot :: proc(v: Value) ---
	val_type :: proc(v: Value) -> Kind ---
	val_as_bool :: proc(v: Value) -> i32 ---
	val_as_number :: proc(v: Value) -> f64 ---
	val_as_bytes :: proc(v: Value, n: ^i32) -> [^]byte ---
	val_seq_len :: proc(v: Value) -> i32 ---
	val_seq_get :: proc(v: Value, i: i32) -> Value ---
	val_dict_len :: proc(v: Value) -> i32 ---
	val_dict_entries :: proc(v: Value, keys, values: [^]Value, n: i32) -> i32 ---
}
