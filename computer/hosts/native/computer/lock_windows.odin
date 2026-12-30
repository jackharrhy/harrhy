package computer
import "core:os"
import win "core:sys/windows"
claim :: proc(f:^os.File) -> bool {
    event:win.OVERLAPPED
    return bool(win.LockFileEx(win.HANDLE(os.fd(f)),3,0,1,0,&event))
}

// process_start supplies NUL for the child's standard streams but also
// inherits unrelated handles. Don't keep the client's pipes alive.
detach_stdio :: proc() {
    ids:=[3]win.DWORD{win.STD_INPUT_HANDLE,win.STD_OUTPUT_HANDLE,win.STD_ERROR_HANDLE}
    for id in ids {
        _=win.SetHandleInformation(win.GetStdHandle(id),win.HANDLE_FLAG_INHERIT,0)
    }
}
