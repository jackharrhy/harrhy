#+build darwin, linux
package player

import posix "core:sys/posix"

provider_available :: proc() -> int {
    poll:=posix.pollfd{fd=0,events={.IN}}
    return int(posix.poll(&poll,1,0))
}
