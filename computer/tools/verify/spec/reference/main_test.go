package main

import (
	"bytes"
	"math"
	"reflect"
	"testing"
	"testing/iotest"
)

func join(parts ...[]byte) []byte { return bytes.Join(parts, nil) }

func call(t *testing.T, s *service, want status, op byte, args ...[]byte) []byte {
	t.Helper()
	data, result := s.dispatch(append([]byte{op}, join(args...)...))
	if result != want || result != ok && len(data) != 0 {
		t.Fatalf("op %d got %d, %d bytes, want %d", op, result, len(data), want)
	}
	return data
}

func same(t *testing.T, got, want []byte) {
	t.Helper()
	if !bytes.Equal(got, want) {
		t.Fatalf("got %x want %x", got, want)
	}
}

func TestFraming(t *testing.T) {
	for _, tail := range [][]byte{nil, {1, 0}, word(0), word(4110), join(word(2), []byte{1})} {
		in := join(word(1), []byte{1}, word(1), []byte{16}, tail)
		var out bytes.Buffer
		serve(iotest.OneByteReader(bytes.NewReader(in)), &out, false)
		same(t, out.Bytes(), join(word(22), word(0), []byte("clock\nhello\nnotes\n"), word(4), word(0xfffffffa)))
	}
}

func TestDocuments(t *testing.T) {
	s := newService(false)
	for _, name := range []string{"", "//notes", "notes/", "./notes", "notes\x00", "Notes"} {
		call(t, s, denied, 2, []byte{1, 0}, []byte(name))
	}
	call(t, s, denied, 2, []byte{32, 0}, []byte("notes"))
	writer := call(t, s, ok, 2, []byte{2, 0}, []byte("/notes"))
	a := call(t, s, ok, 2, []byte{5, 0}, []byte("notes"))
	b := call(t, s, ok, 2, []byte{4, 0}, []byte("notes"))
	clock := call(t, s, ok, 2, []byte{5, 0}, []byte("clock"))
	data := bytes.Repeat([]byte{0, 255}, 2048)
	call(t, s, ok, 5, writer, wide(1), data)
	call(t, s, conflict, 5, writer, wide(1), data)
	call(t, s, ok, 5, writer, wide(0), data)
	same(t, call(t, s, ok, 3, a), join(wide(4096), wide(2), wide(5)))
	same(t, call(t, s, ok, 4, a, wide(4094), word(math.MaxUint32)), data[4094:])
	same(t, call(t, s, ok, 4, a, wide(4096), word(1)), nil)
	call(t, s, invalid, 4, a, wide(math.MaxUint64), word(0))
	call(t, s, denied, 4, b, wide(math.MaxUint64), word(0))
	for _, id := range [][]byte{a, b, clock} {
		same(t, call(t, s, ok, 6, id), []byte{1})
		same(t, call(t, s, ok, 6, id), []byte{0})
	}
	call(t, s, ok, 5, writer, wide(2))
	call(t, s, ok, 5, writer, wide(3), data)
	same(t, call(t, s, ok, 4, clock, wide(0), word(8)), wide(4))
	same(t, call(t, s, ok, 6, a), []byte{1})
	call(t, s, ok, 7, b)
	call(t, s, ok, 7, b)
	call(t, s, stale, 5, b, wide(9))
}

func TestScopes(t *testing.T) {
	a, b := newNamespace(), newNamespace()
	for n, data := range map[*namespace]string{a: "red", b: "blue"} {
		if n.publish("/project/color", &binding{doc: newDocument([]byte(data)), mask: read | delegate}) != ok {
			t.Fatal("publish")
		}
		id, s := n.open("project/color", read|delegate)
		if id != 1 || s != ok {
			t.Fatal(id, s)
		}
	}
	if a.bind(1, b, "project/shared", read) != ok {
		t.Fatal("bind")
	}
	shared, _ := b.open("project/shared", read)
	localPage, _ := b.read(1, 0, 10, nil)
	remotePage, _ := b.read(shared, 0, 10, nil)
	same(t, localPage.data, []byte("blue"))
	same(t, remotePage.data, []byte("red"))
	names, _ := b.list("project")
	if !reflect.DeepEqual(names, []string{"color", "shared"}) {
		t.Fatal(names)
	}
	if b.revoke(shared) != ok || a.bind(1, b, "project/shared", read) != ok {
		t.Fatal("rebind")
	}
	if _, s := b.read(shared, 0, 1, nil); s != stale {
		t.Fatal(s)
	}
}

func TestBindings(t *testing.T) {
	s := newService(true)
	root := call(t, s, ok, 2, []byte{39, 0}, []byte("notes"))
	parent := call(t, s, ok, 18, root, []byte{37, 0})
	peer := call(t, s, ok, 18, root, []byte{1, 0})
	child := call(t, s, ok, 18, parent, []byte{5, 0})
	call(t, s, denied, 18, parent, []byte{2, 0})
	call(t, s, denied, 18, child, []byte{1, 0})
	call(t, s, ok, 5, root, wide(0), []byte("yes"))
	call(t, s, ok, 7, root)
	same(t, call(t, s, ok, 6, child), []byte{1})
	for i := 0; i < 5; i++ {
		call(t, s, ok, 18, parent, []byte{1, 0})
	}
	call(t, s, exhausted, 18, parent, []byte{1, 0})
	call(t, s, ok, 19, parent)
	call(t, s, stale, 18, child, []byte{0, 0})
	call(t, s, stale, 6, child)
	same(t, call(t, s, ok, 4, peer, wide(0), word(3)), []byte("yes"))
	call(t, s, ok, 7, child)
	call(t, s, ok, 2, []byte{1, 0}, []byte("notes"))
}

func TestTicks(t *testing.T) {
	s := newService(true)
	b := make([]byte, 160)
	b[0], b[28], b[12], b[16] = 11, 11, 1, 1
	call(t, s, ok, 16, b[:72])
	b[72] = 80
	b[80], b[84], b[96] = 2, 1, 'a'
	le.PutUint32(b[92:], math.MaxUint32)
	b[112], b[116], b[124], b[156] = 3, 32, 1, 4
	le.PutUint32(b[120:], 3334)
	same(t, call(t, s, ok, 16, b), word(11))
	for at, val := range map[int]uint32{8: 1, 12: 31, 16: 0, 28: 12, 56: 0x7fc00001, 72: 79, 80: 0x10002, 84: math.MaxUint32, 92: 1, 96: 13, 100: 1, 120: 3335, 124: 0, 128: 0x7f800000, 156: 5} {
		bad := bytes.Clone(b)
		le.PutUint32(bad[at:], val)
		call(t, s, invalid, 16, bad)
	}
}

func TestMedia(t *testing.T) {
	s := newService(true)
	pack := func(values ...uint32) []byte {
		var data []byte
		for _, v := range values {
			data = le.AppendUint32(data, v)
		}
		return data
	}
	a := pack(1, 1, 48000, 2, 400, 33)
	same(t, call(t, s, ok, 17, a, pack(2, 1, 48000, 2, 400, 33)), pack(48000, 2, 400, 32))
	same(t, call(t, s, ok, 17, a, pack(2, 1, 48000, 2, 50, 1)), pack(48000, 2, 50, 1))
	for _, bad := range [][]byte{a, pack(2, 0, 48000, 2, 400, 1), pack(2, 1, 48000, 2, 100, 1), pack(2, 1, 48000, 2, 400, 2)} {
		call(t, s, unsupported, 17, a, bad)
	}
	call(t, s, invalid, 17, a)
}

func TestViews(t *testing.T) {
	s := newService(true)
	a := call(t, s, ok, 20, word(1))
	b := call(t, s, ok, 20, word(1))
	other := call(t, s, ok, 20, word(2))
	call(t, s, ok, 21, a, wide(1), word(2))
	call(t, s, conflict, 21, b, wide(0), word(4))
	call(t, s, ok, 21, b, wide(2), word(2))
	call(t, s, unsupported, 21, b, wide(2), word(3))
	call(t, s, denied, 21, b, wide(2), word(4))
	call(t, s, absent, 21, b, wide(2), word(99))
	call(t, s, ok, 23, a)
	call(t, s, ok, 23, b)
	late := call(t, s, ok, 20, word(1))
	call(t, s, stale, 22, a)
	same(t, call(t, s, ok, 22, late), join(wide(2), word(2)))
	same(t, call(t, s, ok, 22, other), join(wide(1), word(0)))
}
