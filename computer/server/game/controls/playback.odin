// The same playback cursor drives the native poll loop and browser worker.
// The host moves bytes. Only the cursor advances the journal or spends an input.
package controls

import n "../../../core/network"

LIVE_READ :: 0x4c495645
STUDIO_ACTION :: 16

Playback :: struct {
    music_clock:Room_Clock,
    probe_at:u64,
    seat: u32,
    sequence, edge, entity_ticks: u64,
    pending: [dynamic]n.Message,
    journal: n.Journal,
    unread: []byte,
    inflight, accepted, frame: n.Message,
    mounts, starting: bool,
}

// A join targets a committed edge. Requiring a further read to return
// Pending would prevent a client with a round trip longer than a tick
// from ever finishing replay. A fresh world still needs its first tick.
start_playback :: proc "contextless" (p:^Playback,sequence,edge:u64) {
    p.sequence,p.edge,p.starting=sequence,edge,true
}

Step :: enum { Ready, Send, Receive, Attachment, Failed }

start_command :: proc(p:^Playback,seq:u64) -> n.Message {
    m:=p.pending[0]
    ordered_remove(&p.pending,0)
    m.sequence=seq
    return m
}

// Only one request may own the stream. An input receipt is a commitment
// at a particular tick, never permission to skip the ticks before it.
advance :: proc(p:^Playback,next:u64,latest:^n.Snapshot) -> Step {
    step:=advance_cursor(p,next,latest)
    // Compiling the first frame can take longer than a whole journal
    // window. An already received snapshot proves the reply is stale.
    // Check at the window boundary so we never wait on a future packet.
    if step==.Ready && p.starting && next>=p.edge {
        if latest!=nil {p.edge=max(p.edge,latest.tick)}
        p.starting=next<p.edge
    }
    return step
}

advance_cursor :: proc(p:^Playback,next:u64,latest:^n.Snapshot) -> Step {
    if next==0 {return .Failed}
    if len(p.unread)!=0 {return .Attachment}
    if p.inflight.kind!=.Join {return .Receive}
    if p.frame.tick==next {return .Ready}
    if p.frame.tick>=next || (p.accepted.tick!=0 && p.accepted.tick<next) {return .Failed}
    if n.journal_pending(&p.journal) {
        p.frame,p.mounts=n.journal_take(&p.journal,next)
        if p.frame.status!=.OK {return .Failed}
        if p.accepted.tick==next {
            if p.accepted!=p.frame {return .Failed}
            p.accepted={}
        }
        return .Ready
    }
    if p.accepted.tick==next {
        p.frame,p.mounts=p.accepted,true
        p.accepted={}
        return .Ready
    }
    if !p.starting && p.accepted.tick==0 && len(p.pending)>0 {
        if p.sequence==max(u64) {return .Failed}
        p.sequence+=1
        p.inflight=start_command(p,p.sequence)
        return .Send
    }
    probe:=next>=p.probe_at && (next>=p.edge || p.probe_at==0)
    if !probe && next>=p.edge && latest!=nil && latest.tick==next {
        state,mounts:=n.entity_command(latest,next)
        if state.status==.OK {
            p.frame,p.mounts=state,mounts
            p.edge=next
            p.entity_ticks+=1
            return .Ready
        }
    }
    p.inflight={kind=.Read,player=p.seat,tick=next,action=LIVE_READ,argument=n.JOURNAL}
    if probe {
        p.inflight.subject=n.TIME_SAMPLE
        p.probe_at=next+15
    }
    return .Send
}

reserve :: proc(p:^Playback,next:u64,m:n.Message) -> bool {
    if m.kind!=.Read || m.action!=n.JOURNAL || m.status!=.OK || m.tick<p.edge {return false}
    p.unread=n.journal_reserve(&p.journal,next,m.tick,m.argument)
    if len(p.unread)==0 {return false}
    p.edge=m.tick
    return true
}

receive :: proc(p:^Playback,next:u64,m:n.Message) -> bool {
    req:=p.inflight
    p.inflight={}
    if req.kind==.Read {
        if req.tick!=next {return false}
        if m.status==.Pending {return true}
        if m.kind==.Read {return reserve(p,next,m)}
        // A bare read reply denotes a single tick without device mounts.
        if m.kind!=.Input || m.status!=.OK || m.tick!=next || m.tick<p.edge {return false}
        if p.accepted.tick==next {
            if m!=p.accepted {return false}
            p.accepted={}
        }
        p.frame,p.mounts,p.edge=m,false,m.tick
        return true
    }
    if req.kind!=.Input || m.status!=.OK || m.kind!=.Input || m.tick<next || m.tick<p.edge {return false}
    grouped:=req.action==STUDIO_ACTION && m.action==STUDIO_ACTION && m.player==0 && m.subject>0
    if !grouped && (m.player!=req.player || m.sequence!=req.sequence || m.action!=req.action ||
        m.argument!=req.argument || m.subject!=req.subject || m.revision!=req.revision) {return false}
    p.accepted,p.edge=m,m.tick
    return true
}
