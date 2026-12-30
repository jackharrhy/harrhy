package game

import "core:fmt"
import "core:os"

canvas_path :: proc(project_id, room: string) -> string {
    if project_id=="" || room=="" { return "" }
    root:=os.get_env("COMPUTER_DATA_DIR",context.temp_allocator)
    if root=="" {
        xdg:=os.get_env("XDG_DATA_HOME",context.temp_allocator)
        if xdg!="" { root=fmt.tprintf("%s/computer",xdg) }
        else {
            home,err:=os.user_home_dir(context.temp_allocator)
            if err!=nil || home=="" { return "" }
            root=fmt.tprintf("%s/.local/share/computer",home)
        }
    }
    for ch in room {
        if !(ch>='a' && ch<='z' || ch>='A' && ch<='Z' || ch>='0' && ch<='9' || ch=='_' || ch=='-') { return "" }
    }
    return fmt.aprintf("%s/worlds/%s/%s/canvas.scd",root,project_id,room)
}
