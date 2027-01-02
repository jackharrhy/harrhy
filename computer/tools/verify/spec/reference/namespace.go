package main

import (
	"bytes"
	"math"
	"sort"
	"strings"
	"unicode/utf8"
)

type status int32

const (
	ok status = -iota
	invalid
	absent
	denied
	stale
	conflict
	unsupported
	exhausted
)

type rights uint16

const (
	read     rights = 1
	write    rights = 2
	observe  rights = 4
	delegate rights = 32
)

type document struct {
	revision uint64
	data     []byte
	onCommit func(uint64)
}

func newDocument(data []byte) *document {
	return &document{revision: 1, data: bytes.Clone(data)}
}

// Grant ancestry belongs to the binding, not to the open that created it.
type binding struct {
	doc     *document
	mask    rights
	parent  *binding
	revoked bool
}

func (b *binding) live() bool {
	if b == nil {
		return false
	}
	for ; b != nil; b = b.parent {
		if b.revoked {
			return false
		}
	}
	return true
}

type opening struct {
	grant *binding
	mask  rights
	seen  uint64
}

type namespace struct {
	names map[string]*binding
	opens map[uint32]*opening
	last  uint32
}

func newNamespace() *namespace {
	return &namespace{names: make(map[string]*binding), opens: make(map[uint32]*opening)}
}

func pathName(path string) (string, bool) {
	path = strings.TrimPrefix(path, "/")
	if !utf8.ValidString(path) {
		return "", false
	}
	for _, part := range strings.Split(path, "/") {
		if part == "" || part == "." || part == ".." {
			return "", false
		}
		for _, r := range part {
			if r <= ' ' || r == 127 || r == '\\' {
				return "", false
			}
		}
	}
	return path, true
}

func (n *namespace) publish(path string, b *binding) status {
	name, valid := pathName(path)
	if !valid || !b.live() || b.mask == 0 {
		return invalid
	}
	for other, g := range n.names {
		if g.live() && (name == other || strings.HasPrefix(name, other+"/") || strings.HasPrefix(other, name+"/")) {
			return conflict
		}
	}
	n.names[name] = b
	return ok
}

func (n *namespace) list(path string) ([]string, status) {
	prefix := ""
	if path != "" && path != "/" {
		name, valid := pathName(path)
		if !valid {
			return nil, invalid
		}
		prefix = name + "/"
	}
	seen := make(map[string]bool)
	var names []string
	for name, g := range n.names {
		if g.live() && strings.HasPrefix(name, prefix) {
			part, _, _ := strings.Cut(name[len(prefix):], "/")
			if !seen[part] {
				names = append(names, part)
				seen[part] = true
			}
		}
	}
	if prefix != "" && len(names) == 0 {
		return nil, absent
	}
	sort.Strings(names)
	return names, ok
}

func (n *namespace) resolve(path string, mask rights) *binding {
	name, valid := pathName(path)
	g := n.names[name]
	if !valid || !g.live() || mask == 0 || mask&^g.mask != 0 {
		return nil
	}
	return g
}

func (n *namespace) open(path string, mask rights) (uint32, status) {
	g := n.resolve(path, mask)
	if g == nil {
		return 0, denied
	}
	if n.last == math.MaxUint32 {
		return 0, exhausted
	}
	n.last++
	n.opens[n.last] = &opening{grant: g, mask: mask, seen: g.doc.revision}
	return n.last, ok
}

func (n *namespace) lookup(id uint32, need rights) (*opening, status) {
	o := n.opens[id]
	if o == nil || !o.grant.live() {
		return nil, stale
	}
	if need&^o.mask != 0 {
		return nil, denied
	}
	return o, ok
}

func (n *namespace) close(id uint32) { delete(n.opens, id) }

func (n *namespace) bind(id uint32, dest *namespace, path string, mask rights) status {
	o, s := n.lookup(id, delegate|mask)
	if s != ok {
		return s
	}
	if mask == 0 {
		return denied
	}
	return dest.publish(path, &binding{doc: o.grant.doc, mask: mask, parent: o.grant})
}

func (n *namespace) revoke(id uint32) status {
	o, s := n.lookup(id, 0)
	if s == ok {
		o.grant.revoked = true
	}
	return s
}

// The single ordered dispatcher serializes snapshots and commits.
type page struct {
	revision, size uint64
	data           []byte
}

func (n *namespace) read(id uint32, offset uint64, count uint32, dst []byte) (page, status) {
	o, s := n.lookup(id, read)
	if s != ok {
		return page{}, s
	}
	d := o.grant.doc
	size := uint64(len(d.data))
	if offset > size {
		return page{}, invalid
	}
	end := offset + min(size-offset, uint64(count))
	return page{d.revision, size, append(dst, d.data[offset:end]...)}, ok
}

func (n *namespace) replace(id uint32, expected uint64, data []byte) status {
	o, s := n.lookup(id, write)
	if s != ok {
		return s
	}
	d := o.grant.doc
	if expected != 0 && expected != d.revision {
		return conflict
	}
	if bytes.Equal(d.data, data) {
		return ok
	}
	if d.revision == math.MaxUint64 {
		return exhausted
	}
	d.data = append(d.data[:0], data...)
	d.revision++
	if d.onCommit != nil {
		d.onCommit(d.revision)
	}
	return ok
}

func (n *namespace) changed(id uint32) (bool, status) {
	o, s := n.lookup(id, observe)
	if s != ok {
		return false, s
	}
	revision := o.grant.doc.revision
	changed := o.seen != revision
	o.seen = revision
	return changed, ok
}
