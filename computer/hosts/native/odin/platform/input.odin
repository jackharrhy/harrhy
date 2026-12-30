package platform

import sdl "vendor:sdl3"

Input :: struct {
    keys: [101]bool,
    modifiers, buttons: u32,
    cursor: [2]f32,
    inside, relative, releasing: bool,
}

// Text is owned by SDL until the next pump. Coordinates and deltas are
// logical except for raw relative motion under a granted pointer lease.
Kind :: enum u32 { Skip, Quit, Key, Text, Pointer, Motion, Blur, Edit, Fullscreen, Frame, Idle, Yield }
Event :: struct {
    kind: Kind,
    code, state, mods: u32,
    pos, delta, wheel: [2]f32,
    text: cstring,
}

shortcut :: u32(8) when ODIN_OS == .Darwin else u32(2)

modifiers :: proc(m: sdl.Keymod) -> u32 {
    return u32(m & sdl.KMOD_SHIFT != {}) | u32(m & sdl.KMOD_CTRL != {})<<1 |
           u32(m & sdl.KMOD_ALT != {})<<2 | u32(m & sdl.KMOD_GUI != {})<<3
}

release :: proc(i: ^Input) -> Event {
    if i.releasing {
        for &held, code in i.keys {
            if held {
                held = false
                return {kind=.Key,code=u32(code)}
            }
        }
        i.releasing = false
    }
    return {}
}

pointer :: proc(i: ^Input, p: [2]f32, state: u32, wheel := [2]f32{}) -> Event {
    delta := p-i.cursor if i.inside else [2]f32{}
    i.cursor, i.inside = p, state != 4
    return {kind=.Pointer,pos=p,delta=delta,code=i.buttons,state=state,wheel=wheel}
}

translate :: proc(i: ^Input, e: ^sdl.Event, scale: f32) -> Event {
    #partial switch e.type {
    case .USER:
        when ODIN_OS == .Darwin { return {kind=.Edit,code=u32(e.user.code)} }
    case .QUIT, .WINDOW_CLOSE_REQUESTED:
        return {kind=.Quit}
    case .WINDOW_FOCUS_LOST, .WINDOW_MINIMIZED, .WINDOW_HIDDEN, .WINDOW_OCCLUDED:
        i.modifiers, i.buttons, i.inside, i.releasing = 0,0,false,true
        return {kind=.Blur,pos=i.cursor}
    case .WINDOW_MOUSE_LEAVE:
        if !i.relative {
            i.buttons = 0
            return pointer(i,i.cursor,4)
        }
    case .KEY_DOWN, .KEY_UP:
        k := e.key
        i.modifiers = modifiers(k.mod)
        // SDL scancodes use USB HID page 7 for the keyboard.
        code := u32(k.scancode)
        if code == 100 { code = 50 } // ISO backslash in the cartridge HID table
        if code < 4 || code > 99 { return {} }
        if code == 68 {
            if k.down && !k.repeat { return {kind=.Fullscreen} }
            return {}
        }
        if k.down && !k.repeat && i.modifiers == shortcut && (code == 9 || code == 10 || code == 25 || code == 26) {
            return {kind=.Edit,code=code}
        }
        if !i.keys[code] && (!k.down || k.repeat) { return {} }
        i.keys[code] = k.down
        return {kind=.Key,code=code,state=2 if k.repeat else u32(k.down),mods=i.modifiers}
    case .TEXT_INPUT:
        if !i.relative && i.modifiers & 14 == 0 && e.text.text != nil { return {kind=.Text,text=e.text.text} }
    case .MOUSE_MOTION:
        if i.relative { return {kind=.Motion,delta={e.motion.xrel,e.motion.yrel},code=i.buttons} }
        return pointer(i,{e.motion.x*scale,e.motion.y*scale},0)
    case .MOUSE_BUTTON_DOWN, .MOUSE_BUTTON_UP:
        bit: u32
        switch e.button.button {
        case 1: bit = 1
        case 2: bit = 4
        case 3: bit = 2
        case: return {}
        }
        if e.button.down { i.buttons |= bit } else { i.buttons &~= bit }
        return pointer(i,{e.button.x*scale,e.button.y*scale},1 if e.button.down else 2)
    case .MOUSE_WHEEL:
        wheel := [2]f32{clamp(-18*e.wheel.x,-4096,4096),clamp(-18*e.wheel.y,-4096,4096)}
        return pointer(i,{e.wheel.mouse_x*scale,e.wheel.mouse_y*scale},3,wheel)
    }
    return {}
}

text_input :: proc(w: ^Window, enabled: bool) {
    if sdl.TextInputActive(w.native) == enabled { return }
    if enabled { _ = sdl.StartTextInput(w.native) }
    else { _ = sdl.StopTextInput(w.native) }
}

grab :: proc(w: ^Window, wanted: bool) -> bool {
    if w.input.relative == wanted { return true }
    if wanted && .INPUT_FOCUS not_in sdl.GetWindowFlags(w.native) { return false }
    if !sdl.SetWindowRelativeMouseMode(w.native,wanted) { return false }
    w.input.relative, w.input.inside, w.input.buttons = wanted,false,0
    return true
}

// The wait is interruptible by native events. Bound a burst so continuous
// pointer motion never starves the desktop clock or autosave.
next :: proc(w: ^Window, launching := false) -> Event {
    if pending := release(&w.input); pending.kind != .Skip { return pending }
    for {
        e: sdl.Event
        now := sdl.GetTicksNS()
        due := w.expose || now >= w.next
        // A busy device can supply multiple bursts between frames. Only
        // preempt input when the presenter is actually due for a tick.
        if w.managed && !due { return {kind=.Yield} }
        ready := !w.managed && !(due && w.burst >= 128) && sdl.PollEvent(&e)
        if !ready && !due {
            ready = sdl.WaitEventTimeout(&e,i32((w.next-now+999_999)/1_000_000))
        }
        if !ready {
            w.burst = 0
            flags := sdl.GetWindowFlags(w.native)
            // A newly shown surface can stay occluded until its first present.
            idle := flags & {.HIDDEN,.MINIMIZED} != {} || (!launching && .OCCLUDED in flags)
            w.next = sdl.GetTicksNS() + (100_000_000 if idle else 8_333_333)
            force := w.expose
            w.expose = false
            return {kind=.Idle if idle else .Frame, code=u32(force)}
        }
        event:=dispatch(w,&e)
        if event.kind!=.Skip { return event }
    }
}

dispatch :: proc(w:^Window, e:^sdl.Event) -> Event {
        w.burst = min(128,w.burst+1)
        #partial switch e.type {
        case .DROP_FILE:
            if w.drop_file != nil && e.drop.windowID == sdl.GetWindowID(w.native) && e.drop.data != nil {
                w.drop_file(w.user,string(e.drop.data))
            }
            return {}
        case .WINDOW_PIXEL_SIZE_CHANGED, .WINDOW_DISPLAY_SCALE_CHANGED, .WINDOW_EXPOSED, .WINDOW_RESTORED:
            w.expose = true
        }
        event := translate(&w.input,e,window_scale(w))
        if event.kind == .Fullscreen {
            _ = sdl.SetWindowFullscreen(w.native,.FULLSCREEN not_in sdl.GetWindowFlags(w.native))
            return {}
        }
        return event
}

schedule :: proc(w:^Window, remaining_ms:f64) {
    w.next=sdl.GetTicksNS()+u64(max(0,remaining_ms)*1_000_000)
}
