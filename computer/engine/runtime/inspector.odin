package simulation

import "engine:mapedit"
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

inspect_row :: proc(row:u32,name:[]u8=nil) -> mapedit.Row {
    return mapedit.inspect(&doc.text,inspector.id,row,name)
}

inspect_select :: proc(row: u32) {
    i := &inspector
    i.error[0], i.value[0] = 0, 0
    f := inspect_row(row, i.name[:])
    i.row, i.edit_key = row, b32(!f.present)
    if f.present {
        if i.name[0]==0 || len(f.value)>=len(i.value) {
            copy_word(i.error[:], "Large field. Use shape tools or the source file.")
        } else { copy_word(i.value[:], f.value) }
    }
    i.caret = u32(len(line_text(i.value[:])))
    i.replace, studio.refresh = true, true
}

inspect_open :: proc(request: string) {
    v := editor()
    obj := mapedit.find(doc.index,doc.selected)
    if obj == nil { notice("Pick an object first."); return }
    i := &inspector
    i.open, i.id = true, doc.selected
    key := request
    if key == "name" && mapedit.inspect_params(&doc.text,obj.id) { key = "params" }
    row := u32(0)
    f := inspect_row(row, i.name[:])
    for f.present && line_text(i.name[:]) != key {
        row += 1
        f = inspect_row(row, i.name[:])
    }
    if f.children { row += 1 }
    if f.present || key == "name" {
        inspect_select(f.present ? row : 1)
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
        } else if inspect_row(row).present { inspect_select(row+1) }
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
                row = inspect_row(row).present ? row+1 : 0
            } else if row > 0 {
                row -= 1
            } else {
                for inspect_row(row).present { row += 1 }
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
