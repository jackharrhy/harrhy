package player

import win "core:sys/windows"

provider_available :: proc() -> int {
    h:=win.GetStdHandle(win.STD_INPUT_HANDLE)
    available:u32
    if !win.PeekNamedPipe(h,nil,0,nil,&available,nil) {return -1}
    return int(available)
}
