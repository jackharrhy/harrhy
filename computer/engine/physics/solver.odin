package physics

Vec :: [3]f32

Closest :: struct {
    a: Vec,
    t: f32,
    b: Vec,
    u: f32,
}
#assert(size_of(Closest)==32)

foreign import solver "footbag.o"
foreign solver {
    fb_link_triangle :: proc "c" (a,b:^Vec, radius:f32, triangle:^[3]Vec, contacts:^[2][4]f32) -> i32 ---
    fb_segment_distance :: proc "c" (a,b,c,d:^Vec, result:^Closest) ---
    fb_rigid_open :: proc "c" (heap: rawptr, bytes: u32) ---
    fb_rigid_close :: proc "c" () ---
    fb_rigid_ground :: proc "c" (points: [^]Vec, n: i32) ---
    fb_rigid_add :: proc "c" (p,v,spin: ^Vec, points: [^]Vec, n: i32, lo,hi: ^Vec, density: f32, mass: ^Mass) -> u64 ---
    fb_rigid_mass :: proc "c" (handle: u64) -> f32 ---
    fb_rigid_mount :: proc "c" (center: ^Vec, axes: ^[3]Vec, half: ^Vec) -> u64 ---
    fb_rigid_cart :: proc "c" (center,half: ^Vec) -> u64 ---
    fb_rigid_drive :: proc "c" (id: u64, target: ^Vec, dt: f32) -> i32 ---
    fb_rigid_wheel :: proc "c" (parent,child: u64,hub,axis: ^Vec,hz,damping,travel: f32) -> u64 ---
    fb_rigid_join :: proc "c" (parent,child: u64,point,axis: ^Vec,hinge: i32) -> u64 ---
    fb_rigid_unjoin :: proc "c" (joint: u64) ---
    fb_rigid_motor :: proc "c" (joint: u64,speed,torque: f32) ---
    fb_rigid_pull :: proc "c" (id: u64,target: ^Vec) ---
    fb_rigid_wake :: proc "c" (id: u64) ---
    fb_rigid_remove :: proc "c" (id: u64) ---
    fb_rigid_step :: proc "c" (dt: f32, substeps: i32) ---
    fb_rigid_read :: proc "c" (id: u64, p,v,spin: ^Vec, axes: ^[3]Vec) -> i32 ---
}
