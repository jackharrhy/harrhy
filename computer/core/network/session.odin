package network

// Only the transport keeps the binding. A successful reconnect supersedes
// the old connection without resetting the player's input sequence.
Peer :: struct {
	player: u32,
	generation: u64,
	hosted: bool,
}

// A shared tick may have a different payload length and subject from
// the individual input. Retries must still match the original request.
Receipt :: struct {
    tick: u64,
    argument, subject: u32,
}

Member :: struct {
	generation: u64,
	ticks: [dynamic]Receipt,
}

Session :: struct {
	cart: Digest,
	members: map[u32]Member,
	journal: [dynamic]Message,
	failed: bool,
}

Handler :: struct {
	data: rawptr,
	authenticate: proc(data: rawptr, player: u32, ticket: Digest) -> bool,
	accept: proc(data: rawptr, input: Message) -> (Digest, Status),
}

destroy :: proc(s: ^Session) {
	for _, member in s.members { delete(member.ticks) }
	delete(s.members)
	delete(s.journal)
	s^ = {}
}

// The caller serializes delivery. Only the cart can advance the world.
// A rejected action must leave it untouched. A failed step halts publication.
handle :: proc(s: ^Session, peer: ^Peer, packet: []byte, h: Handler) -> Message {
	m, status := decode(packet)
	if status != .OK { return {status = status} }
	if m.status != .OK || m.player == 0 { return {status = .Malformed} }
	if s.failed { return {status = .Fault} }
	if m.kind != .Input && (m.argument | m.subject | m.revision) != 0 { return {status = .Malformed} }
	if m.kind == .Join {
		if m.sequence != 0 || m.tick != 0 || m.action != 0 || peer.player != 0 {
			return {status = .Malformed}
		}
		if !h.authenticate(h.data, m.player, m.digest) { return {status = .Denied} }
		member := s.members[m.player]
		if member.generation == max(u64) { return {status = .Fault} }
		member.generation += 1
		s.members[m.player] = member
		peer.player, peer.generation = m.player, member.generation
		return {kind = .Join, player = m.player, sequence = u64(len(member.ticks)),
		        tick = u64(len(s.journal)), digest = s.cart}
	}
	if peer.player != m.player { return {status = .Denied} }
	member := &s.members[m.player]
	if member == nil || member.generation != peer.generation { return {status = .Replaced} }
	if m.digest != (Digest{}) { return {status = .Malformed} }
	if m.kind == .Read {
		if m.tick == 0 || m.sequence != 0 || m.action != 0 { return {status = .Malformed} }
		if m.tick > u64(len(s.journal)) { return {status = .Pending} }
		return s.journal[m.tick-1]
	}
    fresh:bool
    m, fresh = prepare_input(s,peer,m)
    if !fresh { return m }
    m.digest, status = h.accept(h.data, m)
    if status != .OK {
        if status == .Fault { s.failed = true }
        return {status = status}
    }
    append(&s.journal, m)
    acknowledge(s,m)
    return m
}

// The clock may group fresh inputs from distinct peers under one journal
// entry. Check the same generation and sequence rules before staging any.
prepare_input :: proc(s:^Session,peer:^Peer,m:Message) -> (Message,bool) {
    if s.failed { return {status=.Fault},false }
    if m.kind!=.Input || m.status!=.OK || m.digest!=(Digest{}) || m.player==0 ||
       m.sequence==0 || m.tick!=0 { return {status=.Malformed},false }
    if peer.player!=m.player { return {status=.Denied},false }
    member:=&s.members[m.player]
    if member==nil || member.generation!=peer.generation { return {status=.Replaced},false }
    input:=m
	if m.sequence <= u64(len(member.ticks)) {
		receipt:=member.ticks[m.sequence-1]
        prior := s.journal[receipt.tick-1]
		if prior.action != m.action || receipt.argument != m.argument ||
		   receipt.subject != m.subject || prior.revision != m.revision { return {status = .Conflict},false }
		return prior,false
	}
	if m.sequence != u64(len(member.ticks))+1 { return {status = .Gap},false }
    input.tick=u64(len(s.journal))+1
    return input,true
}

acknowledge :: proc(s:^Session,input:Message) {
    member:=&s.members[input.player]
    append(&member.ticks,Receipt{input.tick,input.argument,input.subject})
}
