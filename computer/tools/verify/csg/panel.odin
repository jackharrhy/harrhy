package main

import sim "engine:runtime"

// One tilted triangle with a missing lower-right corner. A rectangular
// hit test would accept a ray through that corner.
check_image_panel :: proc() {
    packet: [33]u32
    packet[0], packet[1], packet[2] = 1, 3, 3
    vertices := [3][5]f32{
        {0,  0, 0, 0, 0},
        {0, -2, 1, 0, 1},
        {4,  0, 0, 1, 0},
    }
    for v, i in vertices {
        for j in 0..<3 {packet[3 + 9*i + j] = transmute(u32)v[j]}
        for j in 0..<2 {packet[9 + 9*i + j] = transmute(u32)v[j+3]}
        packet[30+i] = u32(i)
    }
    original := sim.live_room.meshes
    defer sim.live_room.meshes = original
    meshes := [?]sim.Mesh{{packet = cast([^]u8)&packet, input = "output/glass"}}
    sim.live_room.meshes = meshes[:]
    a := sim.Actor{image_mesh = 1}
    face := sim.image_face(&a)
    assert(face.source == "output/glass")
    assert(face.centre == sim.Vec{2, -1, 0.5} && face.down == sim.Vec{0, -2, 1})
    d, uv := sim.image_hit(&a, {1,-1,2}, {0,0,-1}, 10)
    assert(d == 1.5 && uv == [2]f32{0.25,0.5})
    blocked, _ := sim.image_hit(&a, {1,-1,2}, {0,0,-1}, 1)
    hole, _ := sim.image_hit(&a, {3,-1,2}, {0,0,-1}, 10)
    back, _ := sim.image_hit(&a, {1,-1,-2}, {0,0,1}, 10)
    assert(blocked == 1 && hole == 10 && back == 10)
}
