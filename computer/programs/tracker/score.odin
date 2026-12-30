package tracker

import "shared:graph"

import "shared:studio"
import "computer:audio"

Canvas_Patch :: struct {
    live: audio.Performance,
    route: studio.Route,
    pos: [len(studio.RACK)][2]f32,
    visible: bool,
}
Shelf :: struct {
    items: []audio.Performance,
    index,count: int,
}
Score :: struct {
    using patch: Canvas_Patch,
    shelf: [3]Shelf,
    mounted, writable: bool,
    action: int,
    running,changed,restart: bool,
    card,pattern,octave,selection: int,
    destination,old: [3]u32, // port, handle, epoch
    player: studio.Synth,
    status: string,
}
cell :: proc(score:^Score,row,col:int,wheel:f32) {
    n:=&score.live.song.patterns[score.pattern][row][col]
    base:=(score.octave+1)*12
    if wheel==0 { n^=n^==0 ? u8(base) : 0 }
    else { n^=u8(clamp((n^==0 ? base : int(n^))+(wheel>0 ? 1 : -1),24,96)) }
    score.changed=true
}


// A light accepts a uniform colour. Spatial fields need a sample first.
accepts :: proc(src,dst:graph.Port,field,uniform:bool) -> bool {
    if dst.socket==studio.COLOUR_IN { return field && uniform }
    if field || src.node>=len(studio.RACK) && dst.socket==studio.ENV_IN { return false }
    return src.socket!=studio.STEREO || dst.socket==studio.ENV_IN
}

patch :: proc(score:^Score,src,dst:graph.Port,id:u32) {
    switch dst.socket {
    case studio.ENV_IN: score.route.source=u32(src.socket+1)
    case studio.LEVEL_IN: score.route.dimmer=u32(src.socket+1)
    case studio.COLOUR_IN: score.route.tint=id
    case:
        if !audio.toggle(&score.live.instrument,src.socket,dst.socket) { return }
        score.changed=true
    }
    score.status="Patch changed"
}
