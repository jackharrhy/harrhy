//go:build host

package main

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"
)

// Replay the public actor schedule. Each actor gets its own linear memory,
// namespace and handles. The backing document alone crosses those boundaries.
func caseRun(ctx context.Context, dir, id string, dis bool) {
	code := file(filepath.Join(dir, "target", strings.ReplaceAll(id, "-", "_")+".wasm"))
	validator := file("hosts/web/host_validator.wasm")
	var checkDelay func([]byte)
	var provider *disProvider
	var scopes [5]*namespace
	var advance func(uint32)
	if dis {
		provider = startDis(ctx)
		defer provider.close()
	} else {
		scopes, advance = goFixture(id)
	}
	var carts [5]*machine
	get := func(a uint32) *machine {
		if carts[a] == nil {
			m := &machine{documents: scopes[a], provider: provider}
			m.boot(ctx, code, validator)
			carts[a] = m
		}
		return carts[a]
	}
	defer func() {
		for _, m := range carts {
			if m != nil {
				m.rt.Close(ctx)
			}
		}
	}()
	for i := uint32(0); ; i++ {
		if advance != nil {
			advance(i)
		}
		actor := get(1).g("probe_select", i)
		if int32(actor) < 0 {
			return
		}
		require(actor >= 1 && actor <= 4, "actor")
		m := get(actor)
		m.syscalls = 0
		var rx []byte
		if dis {
			rx = provider.start(i, actor, id)
		} else {
			rx = make([]byte, 80)
			le.PutUint32(rx, i)
			le.PutUint32(rx[12:], 5)
			rx[16] = 1
			le.PutUint32(rx[28:], i)
		}
		tx := m.step(i, rx)
		if dis {
			provider.finish(tx)
		}
		if id == "dsp" {
			if checkDelay == nil {
				checkDelay = m.delay()
			}
			checkDelay(tx)
		}
		fmt.Printf("%d\t%d\t%d\t%x\n", i, actor, m.syscalls, tx)
	}
}

// Project counts are derived from the terminal routes. Attaching a second
// observer does not clone the graph or expose the parent's private routes.
func views(ada, jo *namespace) func(uint32) {
	const path = "mnt/parent/song"
	graph := fixture()
	receiver, s := graph.attach(1)
	require(s == ok, "receiver")
	state := newDocument(nil)
	attach := func(n *namespace) {
		require(n.publish(path, &binding{doc: state, mask: read | observe}) == ok, "monitor")
	}
	return func(i uint32) {
		switch i {
		case 0, 1, 3:
			rev, _, s := graph.inspect(receiver, "in")
			require(s == ok, "terminal")
			source := uint32(1)
			if i == 1 {
				source = 2
			}
			require(graph.route(receiver, rev, "in", source) == ok, "rewire")
			count := 0
			for _, inst := range graph.instances {
				for _, src := range inst.routes {
					if src == 1 {
						count++
					}
				}
			}
			state.data = []byte(fmt.Sprintf("inputs 0 outputs %d", count))
			state.revision++
			if i == 0 {
				attach(ada)
			}
		case 2:
			attach(jo)
		case 5:
			ada.names[path].revoked = true
		}
	}
}

// Exercise the shipping Delay kernel, including its state across blocks.
func (m *machine) delay() func([]byte) {
	kernel, err := m.rt.Instantiate(m.ctx, file("carts/delay/dsp.wasm"))
	must(err)
	descriptor := view(kernel, m.call(kernel, "setup"), 20)
	require(le.Uint32(descriptor) == 0x32505344 && le.Uint32(descriptor[4:]) == 1 && le.Uint32(descriptor[8:]) == 1, "delay descriptor")
	at := le.Uint32(descriptor[16:])
	require(kernel.Memory().WriteUint32Le(at, 256) && kernel.Memory().WriteUint32Le(at+4, 100<<16), "delay controls")
	process := func() { require(m.call(kernel, "process", 128) != 0, "delay process") }
	process()
	process()
	const header = 4 * (8 + 128)
	return func(tx []byte) {
		for j := uint32(0); j < 128; j++ {
			require(kernel.Memory().WriteUint32Le(at+header+8*j, le.Uint32(tx[24+8*j:])), "delay input")
		}
		process()
		for j := uint32(0); j < 128; j++ {
			sample, ok := kernel.Memory().ReadUint32Le(at + header + 1024 + 8*j)
			require(ok && sample == le.Uint32(tx[28+8*j:]), "delay mismatch")
		}
	}
}

func goFixture(id string) ([5]*namespace, func(uint32)) {
	doc := newDocument(nil)
	const path = "project/notes"
	var scopes [5]*namespace
	for i := 1; i <= 4; i++ {
		scopes[i] = newNamespace()
	}
	mount := func(owner, child int, mask rights) {
		g := &binding{doc: doc, mask: mask}
		if owner != 0 {
			g.parent = scopes[owner].resolve(path, mask|delegate)
			require(g.parent != nil, "grant")
		}
		require(scopes[child].publish(path, g) == ok, "mount")
	}
	mount(0, 1, 39)
	mount(1, 2, 39)
	mount(1, 3, 7)
	mount(2, 4, 5)
	var advance func(uint32)
	if id == "project-views" {
		advance = views(scopes[2], scopes[3])
	}
	return scopes, func(i uint32) {
		if advance != nil {
			advance(i)
		}
		if id == "revocation" && i == 4 || id == "remote-execution" && i == 2 {
			scopes[2].names[path].revoked = true
		}
		if id == "revocation" && i == 7 {
			mount(1, 2, 39)
		}
	}
}
