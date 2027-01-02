package main

import (
	"fmt"
	"io"
	"os"
	"time"
)

// All I/O is outside the clock. Each lap starts with new opens and views.
func measure() {
	var workload [][]byte
	for {
		var header [4]byte
		if _, err := io.ReadFull(os.Stdin, header[:]); err == io.EOF {
			break
		} else if err != nil {
			panic(err)
		}
		n := le.Uint32(header[:])
		if n == 0 || n > 4109 {
			panic("invalid frame")
		}
		body := make([]byte, n)
		if _, err := io.ReadFull(os.Stdin, body); err != nil {
			panic(err)
		}
		workload = append(workload, body)
	}
	for i := 0; i < 36; i++ {
		s := newService(true)
		var sum int64
		start := time.Now()
		for _, body := range workload {
			reply, status := s.dispatch(body)
			sum += int64(status) + int64(len(reply))
			if len(reply) > 0 {
				sum += int64(reply[len(reply)-1])
			}
		}
		elapsed := time.Since(start)
		fmt.Println(elapsed.Nanoseconds(), sum)
	}
}
