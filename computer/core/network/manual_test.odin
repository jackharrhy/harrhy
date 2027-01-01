#+build !freestanding
package network

import "core:testing"
import "core:bytes"

@(test)
record_boundaries :: proc(t: ^testing.T) {
	packet := encode({kind=.Input, player=17, sequence=9, subject=123})
	testing.expect(t, len(packet) == 72 && packet[2] == 1 && packet[4] == 17 && packet[8] == 9 && packet[32] == 123)
	for cut in 1..<len(packet) {
		r: Records
		head := packet[:cut]
		_, early := consume(&r, &head)
		testing.expect(t, !early && len(head) == 0)
		both: [2*len(Packet)]byte
		copy(both[:], packet[:])
		copy(both[len(packet):], packet[:])
		tail := both[cut:]
		for _ in 0..<2 {
			got, ok := consume(&r, &tail)
			testing.expect(t, ok && bytes.equal(got, packet[:]))
		}
		testing.expect(t, len(tail) == 0)
	}
}

@(test)
replace_session_and_retry :: proc(t: ^testing.T) {
	s := Session{members=make(map[u32]Member)}
	defer destroy(&s)
	a, b: Peer
	count: int
	h := Handler{
		data=&count,
		authenticate=proc(_: rawptr, p: u32, ticket: Digest) -> bool {
			return p == 7 && ticket[0] == 42
		},
		accept=proc(data: rawptr, m: Message) -> (Digest, Status) {
			(^int)(data)^ += 1
			return {}, .OK
		},
	}
	join := Message{kind=.Join, player=7}
	send :: proc(s: ^Session, p: ^Peer, h: Handler, m: Message) -> Message {
		packet := encode(m)
		return handle(s, p, packet[:], h)
	}
	testing.expect_value(t, send(&s, &a, h, join).status, .Denied)
	join.digest[0] = 42
	testing.expect_value(t, send(&s, &a, h, join).status, .OK)
	m := Message{kind=.Input, player=7, sequence=1, action=3, argument=5}
	accepted := send(&s, &a, h, m)
	testing.expect(t, accepted.status == .OK && accepted.tick == 1)
	resumed := send(&s, &b, h, join)
	testing.expect(t, resumed.status == .OK && resumed.sequence == 1 && resumed.tick == 1)
	testing.expect_value(t, send(&s, &a, h, m).status, .Replaced)
	testing.expect(t, send(&s, &b, h, m) == accepted)
	m.argument += 1
	testing.expect_value(t, send(&s, &b, h, m).status, .Conflict)
	m.sequence = 3
	testing.expect_value(t, send(&s, &b, h, m).status, .Gap)
	testing.expect(t, count == 1 && len(s.journal) == 1)
	m.sequence = 2
	testing.expect_value(t, send(&s, &b, h, m).status, .OK)
	testing.expect(t, count == 2 && len(s.journal) == 2)
}

@(test)
recover_lost_baseline :: proc(t: ^testing.T) {
	sender, receiver: Snapshot
	defer delete(sender.bytes)
	defer delete(receiver.bytes)
	buf: [128]byte
	data: [32]byte
	first := snapshot_write(buf[:], 3, 1, data[:], sender, 0)
	testing.expect(t, snapshot_receive(&receiver, 3, first))
	testing.expect(t, snapshot_set(&sender, 1, data[:]))
	data[0] = 11
	delta := snapshot_write(buf[:], 3, 2, data[:], sender, 1)
	testing.expect(t, len(delta) == HEADER+5)
	testing.expect(t, !snapshot_receive(&receiver, 3, delta[:len(delta)-1]))
	testing.expect(t, !snapshot_receive(&receiver, 2, delta))
	testing.expect(t, receiver.tick == 1 && receiver.bytes[0] == 0)
	testing.expect(t, snapshot_set(&sender, 2, data[:]))
	data[4] = 22
	full := snapshot_write(buf[:], 3, 3, data[:], sender, 1)
	testing.expect(t, len(full) == HEADER+len(data))
	testing.expect(t, snapshot_receive(&receiver, 3, full))
	testing.expect(t, !snapshot_receive(&receiver, 3, full))
	testing.expect(t, receiver.tick == 3 && bytes.equal(receiver.bytes[:], data[:]))
}

@(test)
last_page_first :: proc(t: ^testing.T) {
	pages: Pages
	state: Snapshot
	defer free_pages(&pages)
	defer delete(state.bytes)
	data: [32]byte
	data[31] = 73
	buf: [HEADER+len(data)]byte
	frame := snapshot_write(buf[:], 2, 7, data[:], {}, 0)
	a, b: [PAGE_HEADER+20]byte
	offset := write_page(a[:], frame, 0)
	testing.expect_value(t, offset, 20)
	testing.expect_value(t, write_page(b[:], frame, offset), 40)
	testing.expect(t, !receive_page(&pages, &state, 2, b[:]))
	testing.expect(t, !receive_page(&pages, &state, 2, b[:]))
	testing.expect(t, state.tick == 0 && len(state.bytes) == 0)
	testing.expect(t, receive_page(&pages, &state, 2, a[:]))
	testing.expect(t, state.tick == 7 && bytes.equal(state.bytes[:], data[:]))
}

@(test)
speech_sequence_per_speaker :: proc(t: ^testing.T) {
	cursors: [2]Voice_Cursor
	out: [SPEECH_SAMPLES]f32
	pcm: [SPEECH_BYTES]byte
	pcm[1] = 64
	speech: Speech
	packet: Audible
	src := speech_write(&speech, 7, pcm[:])
	testing.expect(t, speech_relay(&packet, src, 1, 9, 0.5))
	testing.expect_value(t, speech_receive(cursors[:], packet[:], &out), u32(1))
	testing.expect_value(t, out[0], f32(0.25))
	testing.expect_value(t, speech_receive(cursors[:], packet[:], &out), u32(0))
	testing.expect(t, speech_relay(&packet, src, 2, 1, 1))
	testing.expect_value(t, speech_receive(cursors[:], packet[:], &out), u32(2))
	src = speech_write(&speech, 8, pcm[:])
	testing.expect(t, speech_relay(&packet, src, 1, 8, 1))
	testing.expect_value(t, speech_receive(cursors[:], packet[:], &out), u32(0))
	src = speech_write(&speech, 1, pcm[:])
	testing.expect(t, speech_relay(&packet, src, 1, 10, 1))
	testing.expect_value(t, speech_receive(cursors[:], packet[:], &out), u32(1))
}
