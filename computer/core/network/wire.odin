// One fixed-size record per command or receipt on the QUIC journal stream.
// Bulk reads immediately follow their receipt with the declared payload.
package network

import "core:encoding/endian"

MAJOR :: 0
MINOR :: 12

Kind :: enum u8 {Join, Input, Read}
Status :: enum u8 {
	OK, Malformed, Version, Denied, Replaced, Gap, Conflict, Pending, Fault,
}

Packet :: [72]byte
Digest :: [32]byte
Message :: struct {
	kind: Kind,
	status: Status,
	player: u32,
	sequence, tick: u64,
	action, argument, subject, revision: u32,
	digest: Digest, // Join request: ticket. Join reply: cart. Accepted tick: output.
}

encode :: proc(m: Message) -> (p: Packet) {
	p[0], p[1], p[2], p[3] = MAJOR, MINOR, u8(m.kind), u8(m.status)
	endian.unchecked_put_u32le(p[4:], m.player)
	endian.unchecked_put_u64le(p[8:], m.sequence)
	endian.unchecked_put_u64le(p[16:], m.tick)
	endian.unchecked_put_u32le(p[24:], m.action)
	endian.unchecked_put_u32le(p[28:], m.argument)
	endian.unchecked_put_u32le(p[32:], m.subject)
	endian.unchecked_put_u32le(p[36:], m.revision)
	for value, i in m.digest { p[40+i] = value }
	return
}

decode :: proc(p: []byte) -> (Message, Status) {
	if len(p) != len(Packet) { return {}, .Malformed }
	if p[0] != MAJOR || p[1] != MINOR { return {}, .Version }
	if p[2] > u8(Kind.Read) || p[3] > u8(Status.Fault) {
		return {}, .Malformed
	}
	m := Message{
		kind = Kind(p[2]), status = Status(p[3]),
		player = endian.unchecked_get_u32le(p[4:]),
		sequence = endian.unchecked_get_u64le(p[8:]),
		tick = endian.unchecked_get_u64le(p[16:]),
		action = endian.unchecked_get_u32le(p[24:]),
		argument = endian.unchecked_get_u32le(p[28:]),
		subject = endian.unchecked_get_u32le(p[32:]),
		revision = endian.unchecked_get_u32le(p[36:]),
	}
	copy(m.digest[:], p[40:])
	return m, .OK
}

// Only ordered input reaches the cart. Transport credentials, sequence
// cursors and result digests never enter its namespace.
Input :: [28]byte

input :: proc(m: Message) -> (p: Input) {
	endian.unchecked_put_u64le(p[:], m.tick)
	endian.unchecked_put_u32le(p[8:], m.player)
	endian.unchecked_put_u32le(p[12:], m.action)
	endian.unchecked_put_u32le(p[16:], m.argument)
	endian.unchecked_put_u32le(p[20:], m.subject)
	endian.unchecked_put_u32le(p[24:], m.revision)
	return
}
