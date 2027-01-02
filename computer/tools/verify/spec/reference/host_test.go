//go:build host

package main

import (
	"bytes"
	"testing"
)

func TestGuestTransfer(t *testing.T) {
	m := machine{documents: newNamespace()}
	d := newDocument([]byte("old"))
	grant := &binding{doc: d, mask: read | write}
	m.documents.publish("test", grant)
	id, _ := m.documents.open("test", read|write)
	part := func(at uint32, body []byte) status {
		_, s := m.dispatchCJ(join(word(10), word(id), word(1), wide(1), word(at), word(1010), body), nil)
		return s
	}
	first := make([]byte, 996)
	last := make([]byte, 14)
	if part(996, last) != invalid || part(0, first) != ok || string(d.data) != "old" {
		t.Fatal("uncommitted bytes exposed")
	}
	grant.revoked = true
	if part(996, last) != stale || string(d.data) != "old" {
		t.Fatal("revoked writer")
	}
}
func TestGuestReadVersion(t *testing.T) {
	m := machine{documents: newNamespace()}
	d := newDocument([]byte("old"))
	m.documents.publish("test", &binding{doc: d, mask: read})
	id, _ := m.documents.open("test", read)
	buf := bytes.Repeat([]byte{99}, 16)
	if _, s := m.dispatchCJ(join(word(9), word(id), word(1), wide(0)), buf); s != exhausted || buf[0] != 99 {
		t.Fatal("partial version reply")
	}
	if _, s := m.dispatchCJ(join(word(9), word(id), word(2), wide(0)), buf); s != stale || buf[0] != 99 {
		t.Fatal("wrong generation")
	}
}
func TestImageLimits(t *testing.T) {
	src := profile{1920, 1080, 60, 18}
	dst := profile{640, 480, 30, 2}
	if _, s := imageProfile(src, dst); s != unsupported {
		t.Fatal("resized encoded stream")
	}
	src.formats = 2
	if p, s := imageProfile(src, dst); s != ok || p != (profile{640, 360, 30, 2}) {
		t.Fatal(p, s)
	}
}
