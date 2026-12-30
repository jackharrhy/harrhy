package booth

import fe "computer:posix"
import "computer:draw"

foreign import memory "footbag.o"
foreign memory {fe_wasm_arena :: proc "c"(bytes:u32)->rawptr ---}

V :: [3]f32
vertices:[]draw.Vertex
indices:[]u32
faces:int
DARK :: 0xff231b18
TRIM :: 0xff53463f
WALL :: 0xff645753
TUBE :: 0xff84bdff
LED :: 0xfff4ff6e

face :: proc(c,x,y,n:V,tint:u32) {
    i:=faces
    faces+=1
    if vertices==nil {return}
    uv:=[4][2]f32{{0,1},{1,1},{1,0},{0,0}}
    for v,j in ([4]V{c-x-y,c+x-y,c+x+y,c-x+y}) {
        vertices[i*4+j]={v,n,uv[j],tint}
    }
    for k,j in ([6]u32{0,1,2,0,2,3}) {indices[i*6+j]=u32(i*4)+k}
}

box :: proc(c,size:V,tint:u32) {
    for axis in 0..<3 {
        a,b:=(axis+1)%3,(axis+2)%3
        n,x,y:V
        n[axis]=1
        x[a],y[b]=size[a]*0.5,size[b]*0.5
        d:=n*(size[axis]*0.5)
        face(c+d,x,y,n,tint)
        face(c-d,-x,y,-n,tint)
    }
}

room :: proc() {
    box({0,-0.1,1.5},{10,0.2,9},0xff463737)
    box({0,4.65,1.5},{10,0.2,9},DARK)
    box({0,2.25,-3.1},{10,4.6,0.2},WALL)
    box({0,2.25,6.1},{10,4.6,0.2},WALL)
    // Suspended projection wall and recessed warm backlight.
    box({0,2.24,-2.89},{6.64,3.82,0.15},TUBE)
    box({0,2.24,-2.69},{6.59,3.77,0.28},DARK)
    box({0,2.24,-2.53},{6.32,3.55,0.05},TRIM)
    for sign in ([2]f32{-1,1}) {
        box({sign*5.1,2.25,1.5},{0.2,4.6,9},WALL)
        box({sign*4.95,0.2,1.5},{0.12,0.24,9},DARK)
        box({sign*4.85,0.33,1.5},{0.05,0.035,9},TUBE)
        for i in 0..<8 {
            z:=-2.32+f32(i)*1.09
            box({sign*4.94,2.35,z},{0.22,3.64,0.99},TRIM)
            box({sign*4.8,2.35,z},{0.07,3.42,0.89},DARK)
            box({sign*4.73,2.27,z-0.49},{0.04,3.65,0.035},LED)
        }
        // Loudspeaker stacks either side of the projection screen.
        x:=sign*3.96
        box({x,1.36,-2.58},{0.81,2.72,0.68},DARK)
        for i in 0..<3 {
            y:=0.5+f32(i)*0.86
            box({x,y,-2.23},{0.74,0.75,0.06},TRIM)
            face({x,y,-2.193},{0.34,0,0},{0,0.34,0},{0,0,1},0xff0000ff)
        }
        box({x,2.68,-2.22},{0.46,0.024,0.04},LED)
        box({sign*1.89,0.43,2.2},{0.19,0.86,0.84},DARK)
        for i in 0..<3 {
            z:=-1.28+f32(i)*2.8
            box({sign*2.9,4.24,z},{1.7,0.12,0.3},TRIM)
            box({sign*2.9,4.15,z},{1.54,0.06,0.17},TUBE)
        }
    }
    for i in 0..<6 {
        box({0,4.42,-2.43+f32(i)*1.53},{9.72,0.26,0.18},TRIM)
    }
    // Vision mixer, channel faders and a confidence monitor.
    box({0,0.82,2.21},{4.28,0.16,1.14},TRIM)
    box({0,0.93,2.18},{4.19,0.06,1.09},DARK)
    box({-0.83,1.04,1.84},{0.22,0.34,0.18},TRIM)
    box({-0.83,1.37,1.88},{1.31,0.79,0.15},DARK)
    box({-0.83,1.37,1.964},{1.22,0.7,0.025},TRIM)
    for i in 0..<12 {
        x:=0.14+f32(i)*0.15
        box({x,0.966,2.37},{0.023,0.018,0.48},TRIM)
        box({x,1,2.26+0.052*f32(i*7%6)},{0.105,0.06,0.09},WALL)
        box({x,0.99,2.01},{0.102,0.065,0.105},LED if i%3!=2 else TUBE)
    }
    for i in 0..<9 {
        box({-1.58+f32(i)*0.18,0.984,2.56},{0.135,0.06,0.133},TUBE if i%2==0 else TRIM)
    }
}

build :: proc(r:draw.Ring)->fe.Error {
    faces=0
    room()
    bytes:=faces*(4*size_of(draw.Vertex)+6*size_of(u32))
    arena:=cast([^]byte)fe_wasm_arena(u32(bytes))
    if arena==nil {return .No_Memory}
    vertices=(cast([^]draw.Vertex)arena)[:faces*4]
    indices=(cast([^]u32)(&arena[faces*4*size_of(draw.Vertex)]))[:faces*6]
    faces=0
    room()
    draw.mesh(r,1,vertices,indices) or_return
    faces=0
    face({0,2.24,-2.49},{3.11,0,0},{0,1.73,0},{0,0,1},0xffffffff)
    draw.mesh(r,2,vertices[:4],indices[:6]) or_return
    faces=0
    face({-0.83,1.37,1.985},{0.58,0,0},{0,0.32,0},{0,0,1},0xffffffff)
    return draw.mesh(r,3,vertices[:4],indices[:6])
}
