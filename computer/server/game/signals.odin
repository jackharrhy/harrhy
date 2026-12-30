#+build !windows
package game

import "core:sync"
import "core:sys/posix"

interrupt :: proc "c"(sig: posix.Signal) { sync.atomic_store(&interrupted,true) }

listen_for_exit :: proc() {
	posix.signal(.SIGINT,interrupt)
	posix.signal(.SIGTERM,interrupt)
}
