package player

import "core:time"
import win "core:sys/windows"

provider_available :: proc() -> int {
    h:=win.GetStdHandle(win.STD_INPUT_HANDLE)
    available:u32
    if !win.PeekNamedPipe(h,nil,0,nil,&available,nil) {return -1}
    if available==0 {time.sleep(time.Millisecond)}
    return int(available)
}
