//go:build host

package main

import "strings"

// A fragmented replacement belongs to a single machine and a single tick.
// Recheck the grant on every part, including the commit.
type fragment struct {
	id       uint32
	revision uint64
	size     uint32
	data     []byte
}

func (m *machine) dispatchCJ(req, dst []byte) (int32, status) {
	if len(req) < 20 || len(req) > 1024 {
		return 0, invalid
	}
	op, id, gen, arg := le.Uint32(req), le.Uint32(req[4:]), le.Uint32(req[8:]), le.Uint64(req[12:])
	data := req[20:]
	n := m.documents
	switch op {
	case 1, 7, 8:
		if id != 0 || gen != 0 {
			return 0, invalid
		}
		switch op {
		case 1:
			if len(dst) < 8 || arg > 65535 {
				return 0, invalid
			}
			key, s := n.open(string(data), rights(arg))
			if s != ok {
				return 0, s
			}
			// This namespace never recycles slot numbers.
			le.PutUint32(dst, key)
			le.PutUint32(dst[4:], 1)
			return 8, ok
		case 7:
			names, s := n.list(string(data))
			if s != ok {
				return 0, s
			}
			body := strings.Join(names, "\n")
			if len(body) > 0 {
				body += "\n"
			}
			if len(body) > len(dst) {
				return 0, exhausted
			}
			return int32(copy(dst, body)), ok
		case 8:
			if len(data) != 48 || len(dst) < 16 {
				return 0, invalid
			}
			p, s := negotiate(decodeEndpoint(data), decodeEndpoint(data[24:]))
			if s != ok {
				return 0, s
			}
			for i, v := range []uint32{p.width, p.height, p.rate, p.formats} {
				le.PutUint32(dst[i*4:], v)
			}
			return 16, ok
		}
	}
	if op == 6 {
		if gen == 1 {
			n.close(id)
		}
		return 0, ok
	}
	if gen != 1 {
		return 0, stale
	}
	o, s := n.lookup(id, 0)
	if s != ok {
		return 0, s
	}
	d := o.grant.doc
	switch op {
	case 2:
		if len(dst) < 24 {
			return 0, invalid
		}
		clear(dst[:24])
		le.PutUint64(dst, uint64(len(d.data)))
		le.PutUint64(dst[8:], d.revision)
		le.PutUint16(dst[16:], uint16(o.mask))
		return 24, ok
	case 3, 9:
		header := 0
		if op == 9 {
			header = 16
		}
		if len(dst) < header {
			return 0, exhausted
		}
		page, s := n.read(id, arg, uint32(len(dst)-header), dst[header:header])
		if s != ok {
			return 0, s
		}
		if header > 0 {
			if len(dst) == header && arg < page.size {
				return 0, exhausted
			}
			le.PutUint64(dst, page.revision)
			le.PutUint64(dst[8:], page.size)
		}
		return int32(header + len(page.data)), ok
	case 4:
		return 0, n.replace(id, arg, data)
	case 5:
		changed, s := n.changed(id)
		if changed {
			return 1, s
		}
		return 0, s
	case 10:
		if o.mask&write == 0 {
			return 0, denied
		}
		if arg != 0 && arg != d.revision {
			return 0, conflict
		}
		if len(data) <= 8 {
			return 0, invalid
		}
		at, total := le.Uint32(data), le.Uint32(data[4:])
		if total > 4194304 {
			return 0, exhausted
		}
		if total <= 1004 || at >= total || uint32(len(data)-8) != min(996, total-at) {
			return 0, invalid
		}
		if at == 0 {
			m.pending = fragment{id, arg, total, make([]byte, 0, total)}
		}
		f := &m.pending
		if f.id != id || f.revision != arg || f.size != total || int(at) != len(f.data) {
			return 0, invalid
		}
		f.data = append(f.data, data[8:]...)
		if len(f.data) == int(total) {
			body := f.data
			m.pending = fragment{}
			return 0, n.replace(id, arg, body)
		}
		return 0, ok
	}
	return 0, unsupported
}
