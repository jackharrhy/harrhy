package simulation

import kv "computer:kv3"
import fe "computer:posix"

Inspector :: struct {
    open, replace, edit_key: b32,
    opener, row, caret, id: u32,
    name: [48]u8,
    value: [512]u8,
    error: [64]u8,
}

inspector: Inspector

copy_word :: proc(buf: []u8, s: string) -> int {
    n := copy(buf[:len(buf)-1], s)
    buf[n] = 0
    return n
}

// Show the whole object followed by its immediate properties.
inspect_row :: proc(row: u32, name: []u8 = nil) -> ^kv.Field {
    if len(name) > 0 { name[0] = 0 }
    obj := item_value(inspector.id)
    if obj == nil { return nil }
    index := u32(0)
    for f := obj.fields; f != nil; f = f.next {
        key := kv.view(f.key)
        if key == "id" { continue }
        if row == index {
            if len(key) < len(name) { copy_word(name, key) }
            return f
        }
        index += 1
        if f.value.kind != .Object { continue }
        for sub := f.value.fields; sub != nil; sub = sub.next {
            if row == index {
                leaf := kv.view(sub.key)
                if len(key)+1+len(leaf) < len(name) {
                    n := copy(name, key)
                    name[n] = '.'
                    copy_word(name[n+1:], leaf)
                }
                return sub
            }
            index += 1
        }
    }
    return nil
}

inspect_select :: proc(row: u32) {
    i := &inspector
    i.error[0], i.value[0] = 0, 0
    f := inspect_row(row, i.name[:])
    i.row, i.edit_key = row, b32(f == nil)
    if f != nil {
        if i.name[0] == 0 || f.end-f.begin >= len(i.value) ||
           (f.value.kind == .String && f.value.str.len >= len(i.value)) {
            copy_word(i.error[:], "Large field. Use shape tools or the source file.")
        } else if f.value.kind == .String {
            copy_word(i.value[:], kv.text(f.value))
        } else {
            copy_word(i.value[:], string(doc.source[f.begin:f.end]))
        }
    }
    i.caret = u32(len(line_text(i.value[:])))
    i.replace, studio.refresh = true, true
}

inspect_open :: proc(request: string) {
    v := editor()
    obj := item_value(doc.selected)
    if obj == nil { notice("Pick an object first."); return }
    i := &inspector
    i.open, i.id = true, doc.selected
    key := request
    if key == "name" && kv.get(obj, key) == nil && kv.get(obj, "params") != nil { key = "params" }
    row := u32(0)
    f := inspect_row(row, i.name[:])
    for f != nil && line_text(i.name[:]) != key {
        row += 1
        f = inspect_row(row, i.name[:])
    }
    if f != nil && f.value.kind == .Object && f.value.fields != nil { row += 1 }
    if f != nil || key == "name" {
        inspect_select(f != nil ? row : 1)
    } else {
        inspect_select(row)
        i.edit_key = false
        copy_word(i.name[:], key)
        if key == "params" { copy_word(i.value[:], "{}") }
        if key == "smooth_angle" { copy_word(i.value[:], "40") }
    }
    v.keys^ = {}
    studio.look, v.looking^, studio.mode = false, false, .None
}

inspect_commit :: proc() {
    i := &inspector
    if i.id == doc.selected &&
       modify_field(i.id, line_text(i.name[:]), line_text(i.value[:]), false) {
        i.open = false
    } else { copy_word(i.error[:], "Invalid value or read-only field.") }
}

inspect_input :: proc(e: ^Input_Event, rx: [^]u8) -> b32 {
    if !inspector.open { return false }
    context = fe.guest_context()
    studio.refresh = true
    inspector_event(&inspector, e, rx)
    return true
}

inspector_event :: proc(sheet: ^Inspector, e: ^Input_Event, rx: [^]u8) {
    if sheet.opener != 0 && (e.tag == .Text || e.tag == .Key) {
        sheet.opener = 0
        if e.tag == .Text { return }
    }
    row := sheet.row
    if e.tag == .Pointer && e.u[1] == 3 {
        if e.f[5] < 0 {
            if row > 0 { inspect_select(row-1) }
        } else if inspect_row(row) != nil { inspect_select(row+1) }
        return
    }
    if e.tag == .Key && e.u[1] != 0 {
        key, mods := e.u[0], e.u[2]
        switch key {
        case 41:
            sheet.open = false
            return
        case 43, 81, 82:
            back := key == 82 || (key == 43 && mods & 1 != 0)
            if !back {
                row = inspect_row(row) != nil ? row+1 : 0
            } else if row > 0 {
                row -= 1
            } else {
                for inspect_row(row) != nil { row += 1 }
            }
            inspect_select(row)
            return
        case 40:
            if sheet.edit_key {
                sheet.edit_key, sheet.replace, sheet.caret = false, true, 0
            } else { inspect_commit() }
            return
        case 4:
            if mods & 10 != 0 { sheet.replace = true; return }
        }
    }
    field := sheet.edit_key ? sheet.name[:] : sheet.value[:]
    edit_line(field, &sheet.caret, e, rx, &sheet.replace)
}
