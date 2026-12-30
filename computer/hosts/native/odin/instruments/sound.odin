package instruments

import "core:sync"
import "../../../../shared/chip"
import audio "../audio"
import "../platform"
import "../workers"

Sound :: struct {
    mixer: audio.Mixer,
    workers: workers.Realtime,
    armed:bool,
    midi:Midi_Input,
    key_lock:sync.Mutex,
    playback: platform.Playback,
    probe: platform.Clock_Probe,
    settings:[dynamic]u8,
}

create :: proc() -> ^Sound {
    s:=new(Sound)
    chip.prepare_midi(&s.mixer.chip)
    s.mixer.chip.executor={&s.workers,workers.prepare_realtime,workers.run_realtime}
    return s
}

destroy :: proc(s: ^Sound) {
    when #config(COMPUTER_PRESENTER,false) { platform.stop(&s.playback) }
    workers.stop_realtime(&s.workers)
    close_midi(&s.midi)
    delete(s.settings)
    audio.destroy_chip(&s.mixer.chip)
    free(s)
}
