package graphics

import "core:math"
import "../../../../core/abi"
import la "core:math/linalg"

DRAW_INPUT :: abi.DRAW_INPUT

// The camera is right handed, with WebGPU depth in [0,1]. Round once at
// the uniform boundary so adjacent surfaces agree even at right angles.
view_projection :: proc(size: [2]u32, values: ^[9]f32) -> [16]f32 {
    if min(size.x,size.y)==0 { return {} }
    v := [9]f32{0,2,5,0,-0.35,0,55,0.1,200}
    if values != nil { v = values^ }
    near := max(f64(v[7]),0.0001)
    far := max(f64(v[8]),near+0.001)
    angle := f64(v[6])*(math.PI/360)
    h := math.cos(angle)/math.sin(angle)
    w := h/(f64(size.x)/f64(size.y))
    z := far/(near-far)
    projection := matrix[4,4]f64{
        w,0,0,0,
        0,h,0,0,
        0,0,z,z*near,
        0,0,-1,0,
    }
    q := la.quaternion_from_euler_angles_f64(f64(v[3]),f64(v[4]),f64(v[5]),.YXZ)
    rotation := la.matrix4_from_quaternion(conj(q))
    offset := la.matrix4_translate_f64({-f64(v[0]),-f64(v[1]),-f64(v[2])})
    result := cast(matrix[4,4]f32)(projection*rotation*offset)
    return transmute([16]f32)result
}

// The uniform has exactly six vec4 slots. Write the entire block together,
// including cleared argument slots when returning to a fixed program.
mesh_parameters :: proc(vp: ^[16]f32, extent: [4]u32, flags: u32, linear, projected: bool,
                        args: ^[4]f32, dst: ^[24]u32) -> (program: int) {
    switch (flags >> 8) & 255 {
    case 0:
        if linear {
            program = 1
            if flags&12 != 0 { program = 4+int((flags>>3)&3) }
        }
    case 1:
        if !linear { return -1 }
        program = 3 if projected else 2
    case: return -1
    }
    for f,i in vp^ { dst[i] = transmute(u32)f }
    for n,i in extent { dst[i+16] = n }
    for i in 0..<4 { dst[i+20] = transmute(u32)args[i] if args != nil else 0 }
    return
}
