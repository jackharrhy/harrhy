// Shared by the editor, headless authority and game. Keep runtime DSP
// layouts independent from stable socket and property identities.
package studio

import "../../sdk/odin/audio"
import "../graph"
import "../../sdk/odin/pins"

AUDIO_KEY :: 0x41000000
MATERIAL_KEY :: 0x4d000000
TEMPO :: AUDIO_KEY+1
ORDER :: AUDIO_KEY+2
CELL :: AUDIO_KEY+3
SOURCE :: AUDIO_KEY+4
SHAPE :: AUDIO_KEY+5
LEVEL :: AUDIO_KEY+6
BUS :: AUDIO_KEY+7
CUTOFF :: AUDIO_KEY+8
FEEDBACK :: AUDIO_KEY+9
GAIN :: AUDIO_KEY+10
MODULE_POS :: AUDIO_KEY+11

musical_value :: proc(p:^audio.Performance,key,id:u32) -> ^u8 {
    switch key {
    case CELL:
        pattern,row,track:=id>>16,(id>>8)&255,id&255
        if pattern<4 && row<16 && track<4 { return &p.song.patterns[pattern][row][track] }
    case TEMPO: if id==0 { return &p.song.bpm }
    case ORDER: if id<4 { return &p.song.order[id] }
    case SOURCE: if id<4 { return &p.instrument.source[id] }
    case SHAPE: if id<4 { return &p.instrument.shape[id] }
    case LEVEL: if id<4 { return &p.instrument.level[id] }
    case BUS: if id<4 { return &p.instrument.bus[id] }
    case CUTOFF: if id==0 { return &p.instrument.cutoff }
    case FEEDBACK: if id==0 { return &p.instrument.feedback }
    case GAIN: if id==0 { return &p.gain }
    }
    return nil
}

OPERATOR :: MATERIAL_KEY+1
CONTROL :: MATERIAL_KEY+2
PLACE :: MATERIAL_KEY+3
PATCH_KEY :: 0x50000000
FOLLOW :: PATCH_KEY+1
DIMMER :: PATCH_KEY+2
TINT :: PATCH_KEY+3
LEVEL_TRIM :: PATCH_KEY+4

// The stereo programme and the envelope are ordinary typed outputs.
// Keep the instrument's fixed FMC1 routing layout at the codec boundary.
RACK :: [?]string{"Pattern tracker","Voice 01","Voice 02","Voice 03","Voice 04","Low pass","Echo","Stereo out","Cartridges","Envelope","Work light"}
FOLLOWER :: 9
LIGHT :: 10
STEREO :: 10
ENV_OUT :: 11
ENV_IN :: 8
LEVEL_IN :: 9
COLOUR_IN :: 10
Route :: struct {
    source, dimmer, tint: u32, // one-based signal, scalar cable, material node ID
    trim: u32,
}

initial :: proc() -> Route { return {trim=75} }

input :: proc(i:int) -> graph.Port {
    if i<0 { return {} }
    if i<4 { return {i+1,i,.Notes,false} }
    if i<8 { return {min(i+1,7),i,.Audio,false} }
    switch i {
    case ENV_IN: return {FOLLOWER,i,.Audio,false}
    case LEVEL_IN: return {LIGHT,i,.Scalar,false}
    case COLOUR_IN: return {LIGHT,i,.Colour,false}
    }
    return {}
}

output :: proc(i:int) -> graph.Port {
    if i<0 { return {} }
    if i<4 { return {0,i,.Notes,true} }
    if i<=STEREO { return {i-3,i,.Audio,true} }
    if i==ENV_OUT { return {FOLLOWER,i,.Scalar,true} }
    return {}
}

field_type :: proc(kind:pins.Field_Type) -> graph.Kind {
    switch kind {
    case .Value: return .Scalar
    case .Colour: return .Colour
    case .Surface: return .Surface
    case .Pair: return .Pair
    case .Vector: return .Vector
    case .None: return .Invalid
    }
    return .Invalid
}

read :: proc(r:Route,key:u32) -> u32 {
    switch key {
    case FOLLOW: return r.source
    case DIMMER: return r.dimmer
    case TINT: return r.tint
    case LEVEL_TRIM: return r.trim
    }
    return 0
}

valid :: proc(key,val:u32) -> bool {
    switch key {
    case FOLLOW: return val==0 || val<=STEREO+1 && graph.matches(output(int(val)-1),input(ENV_IN))
    case DIMMER: return val==0 || val==ENV_OUT+1
    case TINT: return true
    case LEVEL_TRIM: return val<=100
    }
    return false
}

set :: proc(r:^Route,key,val:u32) -> bool {
    if !valid(key,val) { return false }
    switch key {
    case FOLLOW: r.source=val
    case DIMMER: r.dimmer=val
    case TINT: r.tint=val
    case LEVEL_TRIM: r.trim=val
    }
    return true
}

level :: proc(r:Route,peak:[8]f32) -> f32 {
    if r.source==0 || r.dimmer==0 { return 0 }
    p:=max(peak[6],peak[7])
    if r.source!=STEREO+1 { p=peak[r.source-5] }
    return clamp(p*f32(r.trim)*0.10,0,1)
}

// Project an authored patch into the graph. The DSP codec remains compact.
edge_capacity :: proc(ins:audio.Instrument) -> int {
    return len(ins.source)+6*len(ins.bus)+2
}

edges :: proc(g:^graph.Graph, ins:audio.Instrument, r:Route) -> bool {
    for lane,i in ins.source {
        if lane!=0 && !graph.link(g,output(int(lane)-1),input(i)) { return false }
    }
    for mask,i in ins.bus {
        for j in 0..<6 {
            if mask&(1<<uint(j))!=0 && !graph.link(g,output(j+4),input(i+4)) { return false }
        }
    }
    if r.source!=0 && !graph.link(g,output(int(r.source)-1),input(ENV_IN)) { return false }
    if r.dimmer!=0 && !graph.link(g,output(int(r.dimmer)-1),input(LEVEL_IN)) { return false }
    return true
}
