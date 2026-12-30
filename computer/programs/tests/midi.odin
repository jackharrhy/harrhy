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
