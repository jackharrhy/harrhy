package deck

import song "../../../shared/song"

State :: struct {
    player:song.Player,
    run:bool,
    reset:u8,
    gain:f32,
}

prepare :: proc(state:rawptr, data:[]byte) -> bool {
    v:=cast(^State)state
    return song.prepare(&v.player,data)==""
}

release :: proc(state:rawptr) {
    song.destroy(&(cast(^State)state).player)
}
