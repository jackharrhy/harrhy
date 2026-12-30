#+build !windows
package computer
import "core:os"
foreign import libc "system:c"
foreign libc {
    flock :: proc "c"(fd, flags:i32) -> i32 ---
}
claim :: proc(f:^os.File) -> bool { return flock(i32(os.fd(f)),2|4)==0 }
