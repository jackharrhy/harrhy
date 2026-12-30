package baker

import "core:encoding/json"
import "core:fmt"
import "core:math"
import "core:strings"
import "../../core/kv3"

// Emit the compiler's report in document order while the room is alive.
// The report never retains pointers into another room's arena.
write_report :: proc(b: ^strings.Builder, doc: kv3.Document, i := 0) {
	n := &doc[i]
	v := n.value
	w := strings.to_writer(b)
	buf: [384]byte
	switch n.kind {
	case .Null: strings.write_string(b,"null")
	case .Bool: strings.write_string(b,"true" if v.integer != 0 else "false")
	case .Int: fmt.sbprintf(b,"%d",v.integer)
	case .Float: number(b,buf[:],v.vector[0])
	case .String: json.write_quoted_json_string(w,v.text[0])
	case .Asset: json.write_quoted_json_string(w,fmt.tprintf("%s:%s",v.text[1],v.text[0]))
	case .Vec2,.Vec3,.Color:
		strings.write_byte(b,'[')
		count := 2 if n.kind == .Vec2 else 3 if n.kind == .Vec3 else 4
		for j in 0..<count {
			if j != 0 { strings.write_byte(b,',') }
			number(b,buf[:],v.vector[j])
		}
		strings.write_byte(b,']')
	case .Object,.Array:
		obj := n.kind == .Object
		strings.write_byte(b,'{' if obj else '[')
		for j := i+1; j < n.next; j = doc[j].next {
			if j != i+1 { strings.write_byte(b,',') }
			if obj {
				json.write_quoted_json_string(w,doc[j].key)
				strings.write_byte(b,':')
			}
			write_report(b,doc,j)
		}
		strings.write_byte(b,'}' if obj else ']')
	}
}

@(private)
number :: proc(b: ^strings.Builder, buf: []byte, f: f64) {
	if math.is_nan(f) || math.is_inf(f) { strings.write_string(b,"null"); return }
	strings.write_string(b,kv3.decimal_text(buf,f,true))
}
