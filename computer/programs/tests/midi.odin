package tests

import "core:testing"
import "../tracker"

@(test)
tracker_import :: proc(t: ^testing.T) {
    clip:=[?]byte{
        'M','T','h','d',0,0,0,6,0,0,0,1,0,96,
        'M','T','r','k',0,0,0,12,0,144,60,80,96,128,60,0,0,255,47,0,
    }
    song,ok:=tracker.import_midi(clip[:])
    testing.expect(t,ok && song.bpm==120 && song.patterns[0][0][0]==60)
    for i in 0..<len(clip) {
        _,valid:=tracker.import_midi(clip[:i])
        testing.expect(t,!valid)
    }
}

@(test)
performance_tempo_and_running_status :: proc(t:^testing.T) {
    // Two tracks at 96 PPQ. Tempo doubles at tick 96. The pressure
    // event and note release at tick 192 must keep their source order.
    clip:=[?]byte{
        'M','T','h','d',0,0,0,6,0,1,0,2,0,96,
        'M','T','r','k',0,0,0,11,96,255,81,3,3,208,144,0,255,47,0,
        'M','T','r','k',0,0,0,18,0,144,60,100,96,60,90,96,208,48,0,128,60,0,0,255,47,0,
    }
    events,ok:=tracker.performance(clip[:])
    defer delete(events)
    testing.expect(t,ok && len(events)==4)
    if !ok || len(events)!=4 {return}
    testing.expect(t,events[0]==tracker.Event{0,0x643c90})
    testing.expect(t,events[1]==tracker.Event{500_000_000,0x5a3c90})
    testing.expect(t,events[2]==tracker.Event{750_000_000,0x30d0})
    testing.expect(t,events[3]==tracker.Event{750_000_000,0x3c80})
    _,fits:=tracker.import_midi(clip[:])
    testing.expect(t,!fits)
    for i in 0..<len(clip) {
        partial,valid:=tracker.performance(clip[:i])
        delete(partial)
        testing.expect(t,!valid)
    }
}
