package game

import "core:crypto"
import "core:encoding/hex"
import "core:fmt"
import "core:os"
import "core:strconv"
import "core:strings"
import "core:sync"
import "core:time"
import n "../../core/network"
import ws "../../core/network/socket"

GRANT_TTL :: 30*time.Second

Hosted_Room :: struct {
	id, origin, service, build: string,
    certificate: n.Digest,
	seats: []Hosted_Seat,
	roster: u32,
}

Hosted_Seat :: struct {
	code: string,
	ticket: n.Digest,
    pending_editor, editor: n.Digest,
    renewed: time.Tick,
	generation: u64,
	issued: time.Tick,
	guest, connected: bool,
	ear: Earshot,
	gate: Portal,
	name: [32]byte,
}

configure_room :: proc(s: ^Authority, listener: ^ws.Listener, dir: string) -> string {
	h := &s.hosted
	// Presence and earshot belong to the room, independent of whether
    // invitations come from a file or the website.
    h.seats = make([]Hosted_Seat,len(s.tickets))
    h.id = os.get_env("COMPUTER_ROOM_ID",context.allocator)
	if h.id == "" { return "" }
	h.origin = os.get_env("COMPUTER_PUBLIC_ORIGIN",context.allocator)
	h.service = os.get_env("COMPUTER_ROOM_SECRET",context.allocator)
	if !strings.has_prefix(h.origin,"https://") || len(h.service) < 32 {
		return "hosted rooms require an HTTPS COMPUTER_PUBLIC_ORIGIN and a private COMPUTER_ROOM_SECRET"
	}
	h.build = string(hex.encode(s.world.cart[:]))
	// Explicitly reserve the last N seats for walk-ins. Never lend an
	// invitation seat to an anonymous visitor, even while it is empty.
	guests: u64
	if raw := os.get_env("COMPUTER_GUEST_SEATS",context.temp_allocator); raw != "" {
		count, ok := strconv.parse_u64(raw,10)
		if !ok || count > u64(len(h.seats)) { return "invalid COMPUTER_GUEST_SEATS" }
		guests = count
	}
	for &seat, i in h.seats {
		if i >= len(h.seats)-int(guests) {
			seat.guest = true
			continue
		}
		key: n.Digest
		crypto.rand_bytes(key[:])
		seat.code = string(hex.encode(key[:]))
		file := fmt.tprintf("%s/seat-%d.room",dir,i+1)
		if os.write_entire_file(file,fmt.tprintf("%d.%s",i+1,seat.code),{.Read_User,.Write_User}) != nil {
			return "cannot write hosted seat"
		}
	}
	listener.admit = admit
	return ""
}

close_room :: proc(h: ^Hosted_Room) {
	for seat in h.seats { delete(seat.gate.destination); delete(seat.code) }
	delete(h.seats)
	delete(h.id)
	delete(h.origin)
	delete(h.service)
	delete(h.build)
}

matches_secret :: proc(a,b: string) -> bool {
	return a != "" && len(a) == len(b) && crypto.compare_constant_time(transmute([]byte)a, transmute([]byte)b) == 1
}

// A browser grant only starts an edit lease. The trusted service must
// recheck the signed session and durable room membership to keep it alive.
editing :: proc(seat: ^Hosted_Seat) -> bool {
    return seat.connected && seat.editor != {} && time.tick_since(seat.renewed) < GRANT_TTL
}

admit :: proc(data: rawptr, req: ws.Admission) -> (int,string) {
	s := (^Authority)(data)
	h := &s.hosted
	if !matches_secret(req.service,h.service) || req.origin != h.origin || req.room != h.id { return 403,"" }
	sync.mutex_lock(&s.lock)
	defer sync.mutex_unlock(&s.lock)
	if s.stopping || s.world.failed { return 503,"" }
	player: u32
	editor: n.Digest
    command, _, rest := strings.partition(req.code,".")
    if command == "edit" || command == "renew" || command == "revoke" {
        if command == "renew" {
            index, _, tail := strings.partition(rest,".")
            id, ok := strconv.parse_u64(index,10)
            if !ok || id == 0 || id > u64(len(h.seats)) { return 403,"" }
            player, rest = u32(id), tail
        }
        if len(rest) != 2*len(editor) { return 403,"" }
        _, valid := hex.decode_into_buffer(transmute([]byte)rest, editor[:])
        if !valid || editor == {} { return 403,"" }
        if command == "revoke" {
            for &seat in h.seats {
                if seat.pending_editor == editor { seat.pending_editor = {}; seat.ticket = {} }
                if seat.editor == editor { seat.editor = {} }
            }
            return 200,"{}"
        }
    }
    if req.build != h.build || req.protocol != fmt.tprintf("%d.%d",n.MAJOR,n.MINOR) { return 409,"" }
    if command == "renew" {
        seat := &h.seats[player-1]
        if !editing(seat) || seat.editor != editor { return 403,"" }
        seat.renewed = time.tick_now()
        return 200,"{}"
    }
    if req.code == "guest" || command == "edit" {
		for seat, i in h.seats {
			if !seat.guest || seat.connected { continue }
			if seat.ticket != (n.Digest{}) && time.tick_since(seat.issued) < GRANT_TTL { continue }
			player = u32(i+1)
			break
		}
		if player == 0 { return 503,"" }
	} else {
		dot := strings.index_byte(req.code,'.')
		if dot <= 0 { return 403,"" }
		number, ok := strconv.parse_u64(req.code[:dot],10)
		if !ok || number == 0 || number > u64(len(h.seats)) { return 403,"" }
		player = u32(number)
		if !matches_secret(req.code[dot+1:],h.seats[player-1].code) { return 403,"" }
	}
	seat := &h.seats[player-1]
	ticket: n.Digest
	crypto.rand_bytes(ticket[:])
	seat.pending_editor = editor
    seat.ticket = ticket
	seat.issued = time.tick_now()
	seat.generation = s.world.members[player].generation
	return 200,fmt.tprintf(`%s"player":%d,"ticket":"%s","certificate":"%s"}`,"{",player,string(hex.encode(ticket[:],context.temp_allocator)),string(hex.encode(h.certificate[:],context.temp_allocator)))
}

// Called by the session under the same lock as generation replacement.
consume_grant :: proc(data: rawptr, player: u32, ticket: n.Digest) -> bool {
	s := (^Authority)(data)
	if player == 0 || int(player) > len(s.hosted.seats) { return false }
	seat := &s.hosted.seats[player-1]
	key := ticket
	if seat.ticket == (n.Digest{}) || crypto.compare_constant_time(key[:],seat.ticket[:]) != 1 { return false }
	seat.ticket = {}
	if seat.generation != s.world.members[player].generation || time.tick_since(seat.issued) >= GRANT_TTL { return false }
    seat.editor, seat.pending_editor = seat.pending_editor, {}
    seat.renewed = time.tick_now()
    return true
}
