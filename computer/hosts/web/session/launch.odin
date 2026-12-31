package session

import "base:runtime"
import "../../../engine/mapdata"

launch: mapdata.Launch

@(export)
room_launch :: proc "c" (players,viewer,seed,marker,hosted:u32) -> uintptr {
    context=runtime.default_context()
    launch=mapdata.session_launch(players,viewer,seed,marker,hosted!=0)
    return uintptr(&launch)
}

@(export)
launch_size :: proc "c" () -> int { return len(launch) }
