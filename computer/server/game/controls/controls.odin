// Game input policy shared by the native and browser session clients.
// Physical keys are translated here. Only action IDs cross the wire.
package controls

import "core:encoding/endian"
import n "../../../core/network"
import actions "../../../sdk/odin/actions"

State :: struct { composing, editing, guest: bool }

key :: proc(s: ^State, code, state, mods: u32, revision, document: u32) -> n.Message {
    if state > 1 || code == 0 || code > 0xffff {return {}}
    down := state == 1
    shift := mods & 1 != 0
    shortcut := mods & 10 != 0
    edit := actions.document(code)
    if s.composing {
        if down && (code == actions.Cancel_Key || code == 40 || code == 88) {s.composing = false}
        return {}
    }
    if s.guest && (code == actions.Palette_Key || code == actions.Note_Key) {return {}}
    if down {
        if code == actions.Note_Key || (shift && code == 40) {
            if s.guest {return {}}
            s.composing = true
            return {action = 11, revision = revision}
        }
        if shift && code == actions.Use_Key {
            if !s.guest {s.editing = !s.editing}
            return {}
        }
        if !s.guest && shortcut && edit != 0 && edit <= actions.Redo {
            op := actions.Redo if shift && edit == actions.Undo else edit
            return {action = 14, argument = op, revision = document}
        }
        if s.editing && !s.guest && edit >= actions.East {
            return {action = 14, argument = edit | (mods & 1)<<8 | (mods & 4)<<7, revision = document}
        }
        if shortcut {return {}}
    }
    id := actions.bind(code)
    if id == 0 {return {}}
    return {action = 11, argument = id | state<<16, revision = revision}
}

pointer :: proc(s: ^State, kind, buttons: u32, dx, dy, wheel: f32, revision: u32) -> n.Message {
    if s.composing {return {}}
    switch kind {
    case 0:
        if i32(dx) != 0 || i32(dy) != 0 {
            return {action = 12, argument = u32(i32(dx)), subject = u32(i32(dy)), revision = revision}
        }
    case 1, 2: return {action = 13, argument = kind, subject = buttons, revision = revision}
    case 3:
        if wheel != 0 {return {action = 13, argument = kind, subject = 1 if wheel > 0 else max(u32), revision = revision}}
    case 4: return {action = 11, revision = revision}
    }
    return {}
}

enqueue :: proc(q: ^[dynamic]n.Message, player: u32, event: n.Message) {
    if event.action == 0 {return}
    if event.action == 12 && len(q) > 0 {
        last := &q[len(q)-1]
        if last.action == 12 && last.revision == event.revision && last.player == player {
            last.argument += event.argument
            last.subject += event.subject
            return
        }
    }
    m := event
    m.kind, m.player = .Input, player
    append(q, m)
}

Forecast :: [24]byte

forecast :: proc(pending: []n.Message, units: u32, behind: bool, out: ^Forecast) -> bool {
    dx, dy, held, changed: u32
    controls := [?]u32{actions.Forward, actions.Back, actions.Left, actions.Right, actions.Jump, actions.Duck}
    for m in pending {
        if m.action == 12 {dx += m.argument; dy += m.subject}
        if m.action != 11 {continue}
        id := m.argument & 0xffff
        if id == 0 {changed |= 1<<6} // Clear the extra control slot on focus loss.
        for key, i in controls {
            if id != 0 && key != id {continue}
            mask := u32(1) << uint(i)
            changed |= mask
            if m.argument >> 16 == 1 {held |= mask} else {held &~= mask}
        }
    }
    for value, i in ([6]u32{dx, dy, held, changed, units, u32(behind)}) {
        endian.unchecked_put_u32le(out[i*4:], value)
    }
    return (changed != 0 || dx != 0 || dy != 0) && !behind
}
