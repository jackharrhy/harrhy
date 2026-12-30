// Bake the geometric part of a finish once, in the placed model's metric.
// The original UVs still drive the finish. UV2 addresses a filtered distance
// field so a contact inside a large face never needs new triangles.
package wear

import "core:math"
import "core:math/linalg"
import "core:slice"

Model_Vertex :: struct {
    local, normal: Vec,
    uv: [2]f32,
}
Model_Output :: struct {
    vertices: [dynamic]byte,
    indices: [dynamic]u32,
    lookup: map[[36]byte]u32,
}

@(private)
Shelf :: struct { x,y:int }
Atlas :: struct {
    width:int,
    pixels:[dynamic]byte,
    shelves:map[int]Shelf,
    charts:map[string][2]int,
    scratch:[dynamic]byte,
}

@(private)
place :: proc(a:^Atlas,w,h:int) -> [2]int {
    // Include dimensions in the key. Repeated hardware, flat areas and
    // the two triangles of a quad often have exactly the same mask.
    buf:=a.scratch[:4+w*h]
    buf[0],buf[1],buf[2],buf[3]=byte(w),byte(w>>8),byte(h),byte(h>>8)
    if at,ok:=a.charts[string(buf)]; ok { return at }
    height:=h
    if h>8 { height=(h+7)&~7 }
    row:=a.shelves[height]
    if row.x==0 || row.x+w>a.width {
        row={0,len(a.pixels)/a.width}
        resize(&a.pixels,len(a.pixels)+height*a.width)
    }
    at:=[2]int{row.x,row.y}
    for y in 0..<h {
        copy(a.pixels[(row.y+y)*a.width+row.x:],buf[4+y*w:][:w])
    }
    row.x+=w
    a.shelves[height]=row
    a.charts[string(slice.clone(buf))]=at
    return at
}

@(private)
emit_corner :: proc(out:^Model_Output,v:Model_Vertex,uv:[2]int) {
    packed:[36]byte
    raw:=transmute([32]byte)v
    copy(packed[:],raw[:])
    // Two 14-bit coordinates in half texels. High nibble is reserved
    // for the per-object phase and the plain white vertex sentinel.
    address:=u32(uv.x) | (u32(uv.y)<<14)
    for k in 0..<4 { packed[32+k]=byte(address>>uint(8*k)) }
    idx,found:=out.lookup[packed]
    if !found {
        idx=u32(len(out.vertices)/36)
        out.lookup[packed]=idx
        append(&out.vertices,..packed[:])
    }
    append(&out.indices,idx)
}

// One byte per sample on disk. The closest seam owns its type in the top
// two bits and its distance in mm below. Zero denotes undisturbed stock.
model_face :: proc(a:^Atlas,out:^Model_Output,v:[3]Model_Vertex,t:Triangle,seams:[]Seam,scratch:[]Seam,density:f32) -> bool {
    count:=0
    for s in seams {
        b:=s.a+s.delta
        if abs(linalg.dot(s.a-t.p[0],t.n))>EPS || abs(linalg.dot(b-t.p[0],t.n))>EPS { continue }
        far:=false
        for x,k in s.a {
            if min(x,b[k])>t.hi[k]+0.064 || max(x,b[k])<t.lo[k]-0.064 { far=true; break }
        }
        if far { continue }
        scratch[count]=s
        count+=1
    }
    if count==0 || linalg.length2(t.n)<0.5 {
        for corner in v { emit_corner(out,corner,{}) }
        return true
    }
    // Orient the chart along the long leg, independent of world rotation.
    // On a right triangle choose the longer orthogonal side so the other
    // half of the quad gets the same UVs and can share the same texels.
    edges:=[3]Vec{t.p[1]-t.p[0],t.p[2]-t.p[1],t.p[0]-t.p[2]}
    longest:=0
    for e,i in edges {
        if linalg.length2(e)>linalg.length2(edges[longest]) { longest=i }
    }
    a0,b0:=edges[(longest+1)%3],edges[(longest+2)%3]
    axis:=edges[longest]
    if abs(linalg.dot(a0,b0))<0.0001*linalg.length(a0)*linalg.length(b0) {
        axis=a0 if linalg.length2(a0)>linalg.length2(b0) else b0
    }
    axis=linalg.normalize(axis)
    major:=0
    for f,k in axis { if abs(f)>abs(axis[major]) { major=k } }
    if axis[major]<0 { axis = -axis }
    up:=linalg.cross(t.n,axis)
    uv:[3][2]f32
    lo,hi:[2]f32
    for p,i in t.p {
        delta:=p-t.p[0]
        uv[i]={linalg.dot(delta,axis),linalg.dot(delta,up)}
        for f,k in uv[i] { lo[k],hi[k]=min(lo[k],f),max(hi[k],f) }
    }
    size:=hi-lo
    if min(size.x,size.y)<=0 {
        for corner in v { emit_corner(out,corner,{}) }
        return true
    }
    cells:=size*min(density,f32(a.width-1)/max(size.x,size.y))
    w,h:=1+int(math.ceil(cells.x)),1+int(math.ceil(cells.y))
    origin:=t.p[0]+lo.x*axis+lo.y*up
    step_x,step_y:=axis*(size.x/f32(w-1)),up*(size.y/f32(h-1))
    resize(&a.scratch,4+w*h)
    for j in 0..<h {
        for i in 0..<w {
            p:=origin+f32(i)*step_x+f32(j)*step_y
            nearest:=f32(0.063*0.063)
            kind:=0
            for &s in scratch[:count] {
                d:=distance_sq(&s,p)
                if d<nearest { nearest,kind=d,int(s.kind)+1 }
            }
            a.scratch[4+j*w+i]=byte((kind<<6)+int(math.round(math.sqrt(nearest)*1000))) if kind!=0 else 0
        }
    }
    at:=place(a,w,h)
    if at.y+h>8192 { return false }
    for p,i in uv {
        u:=int(math.round((p.x-lo.x)/size.x*f32(2*(w-1))))
        b:=int(math.round((p.y-lo.y)/size.y*f32(2*(h-1))))
        emit_corner(out,v[i],2*at+[2]int{u,b})
    }
    return true
}
