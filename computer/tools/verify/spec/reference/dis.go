//go:build host

package main

import (
	"context"
	"io"
	"os"
	"os/exec"
)

// The test supervisor selects actors through the guest's probe_select export.
// The VM cannot originate a control message on the provider's private pipe.
type disProvider struct {
	child *exec.Cmd
	send  io.WriteCloser
	recv  io.ReadCloser
}

func startDis(ctx context.Context) *disProvider {
	cmd := exec.CommandContext(ctx, "tools/verify/spec/limbo/serve", "--guest")
	cmd.Stderr = os.Stderr
	in, err := cmd.StdinPipe()
	must(err)
	out, err := cmd.StdoutPipe()
	must(err)
	must(cmd.Start())
	return &disProvider{cmd, in, out}
}

func (p *disProvider) close() { p.send.Close(); must(p.child.Wait()) }
func (p *disProvider) exchange(op byte, data []byte) (int32, []byte) {
	frame := append(word(uint32(len(data)+1)), op)
	_, err := p.send.Write(append(frame, data...))
	must(err)
	var prefix [8]byte
	_, err = io.ReadFull(p.recv, prefix[:])
	must(err)
	n := le.Uint32(prefix[:])
	require(n >= 4 && n <= 4194308, "Dis reply length")
	reply := make([]byte, n-4)
	_, err = io.ReadFull(p.recv, reply)
	must(err)
	return int32(le.Uint32(prefix[4:])), reply
}

func (p *disProvider) start(i, actor uint32, fixture string) []byte {
	// Host events are selected by the harness, never by guest bytes.
	var event byte
	switch fixture {
	case "revocation":
		if i == 4 {
			event = 1
		} else if i == 7 {
			event = 2
		}
	case "remote-execution":
		if i == 2 {
			event = 1
		}
	case "project-views":
		switch i {
		case 0:
			event = 3
		case 1:
			event = 4
		case 2:
			event = 5
		case 3:
			event = 6
		case 5:
			event = 7
		}
	}
	s, rx := p.exchange(1, append(word(i), byte(actor), event))
	require(s == 0 && len(rx) == 80, "Dis input")
	return rx
}

func (p *disProvider) call(req, dst []byte) int32 {
	s, reply := p.exchange(2, append(word(uint32(len(dst))), req...))
	if s < 0 {
		require(len(reply) == 0, "Dis error payload")
		return s - 32
	}
	if s > 0 {
		require(s == 1 && len(reply) == 0, "Dis change")
		return s
	}
	require(len(reply) <= len(dst), "Dis reply capacity")
	return int32(copy(dst, reply))
}

func (p *disProvider) finish(tx []byte) {
	s, b := p.exchange(3, tx)
	require(s == 0 && len(b) == 0, "Dis submission rejected")
}
