package instruments

import "core:sync"
import "core:time"
import patch "../../../../shared/chip"

when ODIN_OS!=.Darwin || !#config(COMPUTER_PRESENTER,false) {
    Midi_Input :: struct {}
    close_midi :: proc(m:^Midi_Input) {}
    update_midi :: proc(s:^Sound) {}
}

arm :: proc(s:^Sound,armed:bool) {
    sync.mutex_lock(&s.key_lock)
    defer sync.mutex_unlock(&s.key_lock)
    if armed!=s.armed {reset_keys(s)}
    s.armed=armed
}

key :: proc(s:^Sound,code,state,mods:u32) -> bool {
    sync.mutex_lock(&s.key_lock)
    defer sync.mutex_unlock(&s.key_lock)
    if code==0 {
        // Losing keyboard focus releases typing, never an external controller.
        s.mixer.chip.keys.typing={}
        stamp:=time.tick_now()._nsec
        patch.enqueue(&s.mixer.chip,0x10040b0,stamp)
        patch.enqueue(&s.mixer.chip,0x1007bb0,stamp)
        return false
    }
    return s.armed && patch.typing(&s.mixer.chip,code,state,mods,time.tick_now()._nsec)
}

reset_keys :: proc(s:^Sound) {
    s.mixer.chip.keys.typing={}
    patch.enqueue(&s.mixer.chip,0,time.tick_now()._nsec)
}

// All physical and synthetic MIDI producers serialize on the input side.
// The mix thread never waits for this lock.
receive :: proc(s:^Sound,word:u32,ns:i64,tag:u32=0)->bool {
    sync.mutex_lock(&s.key_lock)
    defer sync.mutex_unlock(&s.key_lock)
    return s.armed && patch.enqueue(&s.mixer.chip,word,ns,tag)
}
