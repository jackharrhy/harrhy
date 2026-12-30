package layout

import "engine:wear"

Vec :: [3]f32

Body :: struct {
    p, v: Vec,
    ground, duck: b32,
}

Lamp_Edit :: struct {
    mount: u32,
    steps: [8]int,
}

Finish_Picker :: struct {
    lamp: Lamp_Edit,
    brush: bool,
    id,revision,surface,index,count,materials: u32,
    cursor: [2]f32,
    hover: i32,
    opened: u32,
}

Coat_Brush :: struct {
    mode,button,id,part,revision: u32,
    radius: f32,
    profile: wear.Profile,
    view: u32,
    normal: Vec,
    samples: []Vec,
    used: int,
}

Grade :: struct { name: string, file: cstring, edge: u32 }

Sky :: struct { sun: u32, direction: Vec }

Bus :: enum i32 { MASTER, AMBIENT, SFX, MUSIC, UI }

Recording :: struct { offset, frames: u32 }

Cue :: struct {
    first, count: u32,
    gain, low, high, radius: f32,
    loop: i32,
    bus: Bus,
}
