//go:build host

package main

import (
	"fmt"
	"io"
	"os"
	"os/exec"
	"time"
)

// One request per displayed frame bounds the presentation queue. Closing the
// window closes the input pipe and terminates the session.
func (m *machine) window(display, cart string) {
	child := exec.CommandContext(m.ctx, display, cart, "--window")
	child.Stderr = os.Stderr
	input, err := child.StdoutPipe()
	must(err)
	output, err := child.StdinPipe()
	must(err)
	must(child.Start())
	defer func() { output.Close(); must(child.Wait()) }()
	seq := uint32(1)
	var header [4]byte
	var events [96 * 36]byte
	for i := uint32(0); ; i++ {
		start := time.Now()
		_, err := io.ReadFull(input, header[:])
		if err == io.EOF {
			return
		}
		must(err)
		n := le.Uint32(header[:])
		require(n%36 == 0 && int(n) <= len(events), "event buffer")
		_, err = io.ReadFull(input, events[:n])
		must(err)
		rx := m.input(i, &seq, events[:n])
		tx := m.step(i, rx)
		le.PutUint32(header[:], uint32(len(tx)))
		_, err = output.Write(header[:])
		must(err)
		_, err = output.Write(tx)
		must(err)
		if n > 0 {
			fmt.Fprintf(os.Stderr, "tick %d events %d total %d\n", i, n/36, seq-1)
		}
		time.Sleep(time.Second/60 - time.Since(start))
	}
}
