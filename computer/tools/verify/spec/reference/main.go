// The wire adapter owns one private session. No resources survive EOF.
package main

import (
	"bufio"
	"encoding/binary"
	"io"
	"math"
	"os"
	"strings"
)

var le = binary.LittleEndian

func word(v uint32) []byte { return le.AppendUint32(nil, v) }
func wide(v uint64) []byte { return le.AppendUint64(nil, v) }

type handle struct {
	scope *namespace
	local uint32
}

type service struct {
	// Replies are consumed synchronously before the next request.
	reply   [4096]byte
	root    *namespace
	handles map[uint32]handle
	last    uint32
	project *project // non-nil only for the verification pipe
}

func newService(probe bool) *service {
	s := &service{root: newNamespace(), handles: make(map[uint32]handle)}
	clock := newDocument(wide(1))
	notes := newDocument(nil)
	notes.onCommit = func(rev uint64) {
		clock.revision = rev
		le.PutUint64(clock.data, rev)
	}
	const reader = read | observe
	notesMask := reader | write
	if probe {
		notesMask |= delegate
		s.project = fixture()
	}
	s.root.publish("clock", &binding{doc: clock, mask: reader})
	s.root.publish("hello", &binding{doc: newDocument([]byte("hello\n")), mask: reader})
	s.root.publish("notes", &binding{doc: notes, mask: notesMask})
	return s
}

func (s *service) open(n *namespace, path string, mask rights) ([]byte, status) {
	if len(s.handles) == 8 || s.last == math.MaxUint32 {
		if n.resolve(path, mask) == nil {
			return nil, denied
		}
		return nil, exhausted
	}
	id, result := n.open(path, mask)
	if result != ok {
		return nil, result
	}
	s.last++
	s.handles[s.last] = handle{n, id}
	return word(s.last), ok
}

func (s *service) dispatch(body []byte) ([]byte, status) {
	if len(body) == 0 || len(body) > 4109 {
		return nil, invalid
	}
	op, b := body[0], body[1:]
	if op >= 16 && op <= 23 && s.project != nil {
		return s.probe(op, b)
	}
	switch op {
	case 1:
		if len(b) != 0 {
			return nil, invalid
		}
		names, result := s.root.list("")
		var out strings.Builder
		for _, name := range names {
			out.WriteString(name)
			out.WriteByte('\n')
		}
		return []byte(out.String()), result
	case 2:
		if len(b) < 2 {
			return nil, invalid
		}
		return s.open(s.root, string(b[2:]), rights(le.Uint16(b)))
	case 3, 6, 7:
		if len(b) != 4 {
			return nil, invalid
		}
	case 4:
		if len(b) != 16 {
			return nil, invalid
		}
	case 5:
		if len(b) < 12 {
			return nil, invalid
		}
	default:
		return nil, unsupported
	}
	wire := le.Uint32(b)
	h, found := s.handles[wire]
	if op == 7 {
		if found {
			h.scope.close(h.local)
			delete(s.handles, wire)
		}
		return nil, ok
	}
	if !found {
		return nil, stale
	}
	switch op {
	case 3:
		o, result := h.scope.lookup(h.local, 0)
		if result != ok {
			return nil, result
		}
		d := o.grant.doc
		out := make([]byte, 24)
		le.PutUint64(out, uint64(len(d.data)))
		le.PutUint64(out[8:], d.revision)
		le.PutUint16(out[16:], uint16(o.mask)) // document kind and reserved are both zero
		return out, ok
	case 4:
		p, result := h.scope.read(h.local, le.Uint64(b[4:]), le.Uint32(b[12:]), s.reply[:0])
		return p.data, result
	case 5:
		return nil, h.scope.replace(h.local, le.Uint64(b[4:]), b[12:])
	case 6:
		changed, result := h.scope.changed(h.local)
		if result != ok {
			return nil, result
		}
		if changed {
			return []byte{1}, ok
		}
		return []byte{0}, ok
	}
	return nil, unsupported
}

func decodeEndpoint(b []byte) endpoint {
	return endpoint{direction(le.Uint32(b)), streamKind(le.Uint32(b[4:])),
		profile{le.Uint32(b[8:]), le.Uint32(b[12:]), le.Uint32(b[16:]), le.Uint32(b[20:])}}
}

func (s *service) probe(op byte, b []byte) ([]byte, status) {
	if op == 16 {
		number, result := tickNumber(b)
		if result != ok {
			return nil, result
		}
		return word(number), ok
	}
	sizes := [...]int{17: 48, 18: 6, 19: 4, 20: 4, 21: 16, 22: 4, 23: 4}
	if len(b) != sizes[op] {
		return nil, invalid
	}
	id := le.Uint32(b)
	switch op {
	case 17:
		p, result := negotiate(decodeEndpoint(b), decodeEndpoint(b[24:]))
		if result != ok {
			return nil, result
		}
		out := le.AppendUint32(s.reply[:0], p.width)
		for _, v := range []uint32{p.height, p.rate, p.formats} {
			out = le.AppendUint32(out, v)
		}
		return out, ok
	case 18, 19:
		h, found := s.handles[id]
		if !found {
			return nil, stale
		}
		if op == 19 {
			return nil, h.scope.revoke(h.local)
		}
		mask := rights(le.Uint16(b[4:]))
		child := newNamespace()
		if result := h.scope.bind(h.local, child, "grant", mask); result != ok {
			return nil, result
		}
		return s.open(child, "grant", mask)
	case 20:
		v, result := s.project.attach(id)
		if result != ok {
			return nil, result
		}
		return word(v), ok
	case 21:
		return nil, s.project.route(id, le.Uint64(b[4:]), "in", le.Uint32(b[12:]))
	case 22:
		rev, source, result := s.project.inspect(id, "in")
		if result != ok {
			return nil, result
		}
		return le.AppendUint32(le.AppendUint64(s.reply[:0], rev), source), ok
	case 23:
		return nil, s.project.detach(id)
	}
	return nil, unsupported
}

func serve(in io.Reader, out io.Writer, probe bool) {
	s := newService(probe)
	w := bufio.NewWriter(out)
	var data [4109]byte
	for {
		if _, err := io.ReadFull(in, data[:4]); err != nil {
			return
		}
		n := le.Uint32(data[:])
		if n == 0 || n > uint32(len(data)) {
			return
		}
		if _, err := io.ReadFull(in, data[:n]); err != nil {
			return
		}
		payload, result := s.dispatch(data[:n])
		if result != ok {
			payload = nil
		}
		w.Write(word(4 + uint32(len(payload))))
		w.Write(word(uint32(result)))
		w.Write(payload)
		if w.Flush() != nil {
			return
		}
	}
}

var cartridgeMain func([]string)

func main() {
	if cartridgeMain != nil && len(os.Args) > 1 && os.Args[1] == "--cart" {
		cartridgeMain(os.Args[2:])
		return
	}
	if len(os.Args) == 2 && os.Args[1] == "--measure" {
		measure()
		return
	}
	probe := len(os.Args) == 2 && os.Args[1] == "--probe"
	if len(os.Args) != 1 && !probe {
		os.Exit(2)
	}
	serve(os.Stdin, os.Stdout, probe)
}
