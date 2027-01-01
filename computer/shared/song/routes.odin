package playback

SAMPLER_QUANTUM :: 128
Sampler_Route :: struct {
    source:int,
    gain:f32,
    observe:bool,
    generation:u64,
    samples:[SAMPLER_QUANTUM]Stereo,
}

// Slots and bank entries use the document's one-based instrument numbers.
// Changing the bank ends only this slot's old voices, including release tails.
patch_instrument :: proc(p:^Graph,slot,source:int,gain:f32=1,observe:=true)->bool {
    if slot<1 || slot>len(p.routes) || source<0 || source>len(p.routes) || !(gain>=0 && gain<=4) {return false}
    r:=&p.routes[slot-1]
    if r.source!=source {
        for &v in p.voices[:p.used] {if v.slot==slot-1 {v.dead=true}}
        prune(p)
        r.samples={}
    }
    r.source,r.gain,r.observe=source,gain,observe
    return true
}

sampler_scope :: proc(p:^Graph,slot:int)->[]Stereo {
    if slot<1 || slot>len(p.routes) {return nil}
    r:=&p.routes[slot-1]
    if r.generation!=p.generation {r.samples={};r.generation=p.generation}
    return r.samples[:min(p.span,SAMPLER_QUANTUM)]
}

@(private)
record_sampler :: proc(p:^Graph,r:^Sampler_Route,lane:[]Stereo,start:int) {
    base:=p.span+start
    if base>=SAMPLER_QUANTUM {return}
    if r.generation!=p.generation {r.samples={};r.generation=p.generation}
    for x,i in lane[:min(len(lane),SAMPLER_QUANTUM-base)] {r.samples[base+i]+=x}
}

@(private)
record_sample :: proc(p:^Graph,r:^Sampler_Route,x:Stereo,i:int) {
    if p.span+i>=SAMPLER_QUANTUM {return}
    if r.generation!=p.generation {r.samples={};r.generation=p.generation}
    r.samples[p.span+i]+=x
}
