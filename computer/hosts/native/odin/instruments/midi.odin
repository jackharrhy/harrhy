package instruments

import "core:sync"
import patch "../../../../shared/chip"

when ODIN_OS!=.Darwin || !#config(COMPUTER_PRESENTER,false) {
    Midi_Input :: struct {}
    close_midi :: proc(m:^Midi_Input) {}
    update_midi :: proc(s:^Sound) {}
}

arm :: proc(s:^Sound,armed:bool) {
    sync.mutex_lock(&s.key_lock)
    defer sync.mutex_unlock(&s.key_lock)
    if armed!=s.armed {patch.midi(&s.mixer.chip,0)}
    s.armed=armed
}

key :: proc(s:^Sound,code,state,mods:u32) -> bool {
    sync.mutex_lock(&s.key_lock)
    defer sync.mutex_unlock(&s.key_lock)
    if code==0 {patch.midi(&s.mixer.chip,0);return false}
    return s.armed && patch.typing(&s.mixer.chip,code,state,mods)
}
