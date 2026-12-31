package session

import "base:runtime"
import actions "../../../sdk/odin/actions"
import n "../../../core/network"
import controls "../../../server/game/controls"

// A call borrows these buffers until the next synchronous call. A session
// instance belongs to exactly one worker. No callback holds a Wasm pointer.
packet: n.Packet
digest: n.Digest
command: n.Input
message: n.Message

@(export)
packet_ptr :: proc "c" () -> uintptr {return uintptr(&packet)}
@(export)
packet_length :: proc "c" () -> int {return len(packet)}
@(export)
digest_ptr :: proc "c" () -> uintptr {return uintptr(&digest)}
@(export)
digest_length :: proc "c" () -> int {return len(digest)}
@(export)
command_length :: proc "c" () -> int {return len(command)}
@(export)
minor :: proc "c" () -> u32 {return n.MINOR}

@(export)
encode :: proc "c" (kind, player: u32, seq, tick: u64, action, argument, subject, revision: u32) {
    context = runtime.default_context()
    packet = n.encode({kind=n.Kind(kind), player=player, sequence=seq, tick=tick, action=action,
                       argument=argument, subject=subject, revision=revision, digest=digest})
}

@(export)
decode :: proc "c" (size: int) -> bool {
    context = runtime.default_context()
    if size != len(packet) {return false}
    m, why := n.decode(packet[:])
    if why != .OK {return false}
    message, digest = m, m.digest
    return true
}

@(export)
input :: proc "c" (tick: u64, player, action, argument, subject, revision: u32) -> uintptr {
    context = runtime.default_context()
    command = n.input({tick=tick, player=player, action=action, argument=argument, subject=subject, revision=revision})
    return uintptr(&command)
}

@(export)
kind :: proc "c" () -> u32 {return u32(message.kind)}
@(export)
status :: proc "c" () -> u32 {return u32(message.status)}
@(export)
player :: proc "c" () -> u32 {return message.player}
@(export)
sequence :: proc "c" () -> u64 {return message.sequence}
@(export)
tick :: proc "c" () -> u64 {return message.tick}
@(export)
action :: proc "c" () -> u32 {return message.action}
@(export)
argument :: proc "c" () -> u32 {return message.argument}
@(export)
subject :: proc "c" () -> u32 {return message.subject}
@(export)
revision :: proc "c" () -> u32 {return message.revision}

state: controls.State
play: controls.Playback
view: controls.Forecast

@(export)
begin :: proc "c" (id: u32, guest: bool) {
    context = runtime.default_context()
    delete(play.pending)
    delete(play.journal.data)
    play=controls.Playback{seat=id}
    play.pending.allocator=runtime.default_wasm_allocator()
    state=controls.State{guest=guest}
    n.reset_pages(&pages)
    clear(&latest.bytes)
    latest.tick = 0
}

@(export)
key :: proc "c" (code, down, mods, rev: u32) {
    context = runtime.default_context()
    controls.enqueue(&play.pending,play.seat,controls.key(&state,code,down,mods,rev,rev))
}

@(export)
pointer :: proc "c" (event, buttons: u32, dx, dy, wheel: f32, rev: u32) {
    context = runtime.default_context()
    controls.enqueue(&play.pending,play.seat,controls.pointer(&state,event,buttons,dx,dy,wheel,rev))
}

@(export)
forecast :: proc "c" (units: u32, behind: bool) -> uintptr {
    context = runtime.default_context()
    controls.forecast(play.pending[:],units,behind,&view)
    return uintptr(&view)
}

@(export)
forecast_length :: proc "c" () -> int {return len(view)}

rx: [dynamic]byte
latest: n.Snapshot
pages: n.Pages
feedback: n.Feedback

@(export)
datagram_ptr :: proc "c" (length: int) -> uintptr {
    context = runtime.default_context()
    context.allocator = runtime.default_wasm_allocator()
    if length <= 0 || resize(&rx,length) != nil {return 0}
    return uintptr(raw_data(rx))
}

@(export)
snapshot :: proc "c" (generation: u64) -> u64 {
    context = runtime.default_context()
    context.allocator = runtime.default_wasm_allocator()
    if !n.receive_page(&pages,&latest,generation,rx[:]) {return 0}
    feedback = n.snapshot_ack(generation,latest.tick)
    return latest.tick
}

@(export)
state_ptr :: proc "c" () -> uintptr {return uintptr(raw_data(latest.bytes))}
@(export)
state_length :: proc "c" () -> int {return len(latest.bytes)}
@(export)
feedback_ptr :: proc "c" () -> uintptr {return uintptr(&feedback)}
@(export)
feedback_length :: proc "c" () -> int {return len(feedback)}

// The browser supplies PCM and transports opaque datagrams. Native and
// browser playback accept exactly the same speakers, levels and ordering.
chat: n.Voice

@(export)
voice_begin :: proc "c" (count:int) -> bool {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    return n.voice_begin(&chat,count)
}

@(export)
voice_encode :: proc "c" (size:int) -> int {
    context=runtime.default_context()
    if size!=0 && (size!=n.SPEECH_BYTES || size!=len(rx)) {return 0}
    return len(n.voice_encode(&chat,rx[:size]))
}

@(export)
voice_ptr :: proc "c" () -> uintptr {return uintptr(&chat.packet)}

@(export)
voice_decode :: proc "c" () -> u32 {
    context=runtime.default_context()
    return n.voice_decode(&chat,rx[:])
}

@(export)
audio_ptr :: proc "c" () -> uintptr {return uintptr(&chat.samples)}
@(export)
audio_count :: proc "c" () -> int {return len(chat.samples)}
@(export)
audio_rate :: proc "c" () -> int {return n.SPEECH_RATE}

@(export)
visitor :: proc "c" () {
    state = controls.State{guest=true}
}

@(export)
state_tag :: proc "c" () -> u32 {return n.STATE_TAG}

@(export)
play_start :: proc "c" (sequence,edge:u64) {
    controls.start_playback(&play,sequence,edge)
}

// Positive means exchange one packet. Zero makes the verified command
// available to the worker. The network callback only copies opaque bytes.
@(export)
play_step :: proc "c" (next:u64) -> int {
    context=runtime.default_context()
    switch controls.advance(&play,next,&latest) {
    case .Ready:
        message,digest=play.frame,play.frame.digest
        return 0
    case .Send:
        packet=n.encode(play.inflight)
        return len(packet)
    case .Receive,.Attachment,.Failed: return -1
    }
    return -1
}

@(export)
play_reply :: proc "c" (next:u64) -> int {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    m,status:=n.decode(packet[:])
    // A revoked edit is rejected before it enters the ordered journal.
    // Reuse the sequence number for the next movement, without reconnecting.
    if status == .OK && m.status == .Denied && play.inflight.kind == .Input &&
       (play.inflight.action >= 14 || (play.inflight.action == 11 && play.inflight.argument & 65535 == actions.Palette)) {
        play.inflight = {}
        play.sequence -= 1
        return -2
    }
    if status!=.OK || !controls.receive(&play,next,m) {return -1}
    return len(play.unread)
}

@(export)
play_body :: proc "c" (size:int) -> uintptr {
    if size<=0 || size!=len(play.unread) {return 0}
    dst:=uintptr(raw_data(play.unread))
    play.unread=nil
    return dst
}

@(export)
play_edge :: proc "c" () -> u64 {return play.edge}
@(export)
play_clock :: proc "c" (sent_ms,received_ms:f64) -> f64 {
    context=runtime.default_context()
    if received_ms>0 {
        m,status:=n.decode(packet[:])
        if status==.OK {controls.observe(&play.music_clock,i64(sent_ms*1000),i64(received_ms*1000),m)}
    }
    return f64(play.music_clock.origin_us)/1000
}

@(export)
play_snapshots :: proc "c" () -> u64 {return play.entity_ticks}
@(export)
play_mounts :: proc "c" () -> bool {return play.mounts}
