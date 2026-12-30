package author

import "core:slice"
import "../compiler"

// The two cached images each own their source dependencies. Undo can show
// an older image while the current solver still holds its last good revision.
Editor :: struct {
	scene: Session,
	workers: Workers,
	history: compiler.Session,
	recent: [2]^Snapshot,
}

close :: proc(e: ^Editor) {
	stop(&e.workers)
	destroy(&e.scene)
	compiler.close(&e.history)
	for item in e.recent { release(item) }
	e^ = {}
}

preview :: proc(e: ^Editor, bytes: []byte, roots: Roots, settings: Settings,
                input: ^compiler.Input, reply: compiler.Reply) -> string {
    if len(bytes)>=8 && string(bytes[:4])=="FBU1" {
        header: [1]u32le
        copy(slice.reinterpret([]byte,header[:]),bytes[4:8])
        patches,err := unpack(string(bytes[8:]),i64(header[0]),roots,settings)
        if err!="" { return err }
        dst := reply.resize(reply.handle,len(patches))
        if len(dst)<len(patches) { return "unpack reply refused" }
        copy(dst,patches)
        return ""
    }
	p, issue := compiler.stage(&e.history,bytes,input.limits.response)
	if issue != "" { return issue }
	if p.hit != 0 {
		for key,i in compiler.recent(&e.history) {
			if key != p.hit || !current(e.recent[i], roots) { continue }
			if err := compiler.publish(&e.history,p,nil,reply); err != "" { return err }
			if i == 1 { e.recent[0],e.recent[1] = e.recent[1],e.recent[0] }
			return ""
		}
	}
	input.preview = true
	input.dispatch = dispatcher(&e.workers)
	out, next := build(p.text, roots, settings, input, e.scene, e.history.storage)
	if out.err != "" { return out.err }
	if err := compiler.publish(&e.history,p,&out,reply); err != "" {
		destroy(&next)
		return err
	}
	if out.reusable {
		release(e.recent[1])
		e.recent[0],e.recent[1] = compiler.share(next.inputs),e.recent[0]
	} else {
		for item in e.recent { release(item) }
		e.recent = {}
	}
	destroy(&e.scene)
	e.scene = next
	return ""
}
