#+build !freestanding
package wear

import "core:testing"

@(test)
model_seams :: proc(t:^testing.T) {
    // Joint between two tabletop triangles, an exposed end and an object
    // resting on top, using separate keys as if imported from different files.
    top:=triangle({{0,0,0},{0,0,1},{1,0,0}},{0,1,0},{1,1})
    other:=triangle({{1,0,0},{0,0,1},{1,0,1}},{0,1,0},{1,1})
    end:=triangle({{0,0,0},{0,-0.1,0},{0,0,1}},{-1,0,0},{1,1})
    base:=triangle({{0.35,0,0.1},{0.35,0,0.4},{0.35,0.1,0.1}},{-1,0,0},{2,1})
    _,_,_,diagonal:=junction(&top,&other)
    testing.expect(t,!diagonal)
    tris:=[4]Triangle{top,other,end,base}
    seams:=make([]Seam,collect(tris[:],nil))
    defer delete(seams)
    collect(tris[:],seams)
    edges,contacts,feet:=0,0,0
    for &s in seams {
        switch s.kind {
        case .Contact:
            contacts+=1
            testing.expect(t,s.key==top.key && distance_sq(&s,{0.35,0,0.2})<1e-9)
        case .Foot:
            feet+=1
            testing.expect(t,s.key==base.key)
        case .Edge:
            edges+=1
            testing.expect(t,s.key==top.key && distance_sq(&s,{0,0,0.3})<1e-9)
        }
    }
    testing.expect(t,edges==2 && feet==1 && contacts==1)
    for &p in base.p { p.y+=0.02 }
    raised:=triangle(base.p,base.n,base.key)
    _,_,_,touching:=junction(&top,&raised)
    testing.expect(t,!touching)
}

@(test)
model_distance_interpolation :: proc(t:^testing.T) {
    // A contact in the middle of a broad face must survive the bake.
    face:=triangle({{0,0,0},{0,0,0.6},{1.2,0,0}},{0,1,0},{1,1})
    seams:=[2]Seam{
        {kind=.Contact,a={0.3,0,0.1},delta={0,0,0.2},inverse=25},
        {kind=.Edge,a={0.3,-0.01,0.1},delta={0,0,0.2},inverse=25},
    }
    scratch:[2]Seam
    v:[3]Model_Vertex
    for p,i in face.p { v[i]={{p.x*0.5,0,p.z},face.n,{p.x,p.z}} }
    out:Model_Output
    defer delete(out.vertices)
    defer delete(out.indices)
    defer delete(out.lookup)
    atlas:=Atlas{width=256}
    defer delete(atlas.pixels)
    defer delete(atlas.shelves)
    defer delete(atlas.scratch)
    defer {
        for key in atlas.charts { delete(key) }
        delete(atlas.charts)
    }
    testing.expect(t,model_face(&atlas,&out,v,face,seams[:],scratch[:],160))
    testing.expect(t,len(out.indices)==3 && len(out.vertices)==108)
    // Interpolate the baked UV2 at the middle of the contact, independent
    // of chart packing and orientation. Check the bare area beside it too.
    sample :: proc(o:^Model_Output,a:^Atlas,weights:[3]f32) -> byte {
        uv:[2]f32
        for w,i in weights {
            p:=o.vertices[36*o.indices[i]+32:][:4]
            id:=u32(p[0])|u32(p[1])<<8|u32(p[2])<<16|u32(p[3])<<24
            uv+=w*0.5*[2]f32{f32(id&16383),f32((id>>14)&16383)}
        }
        return a.pixels[int(uv.y+0.5)*a.width+int(uv.x+0.5)]
    }
    contact:=sample(&out,&atlas,{1-1.0/3-0.25,1.0/3,0.25})
    testing.expect(t,contact>=128 && contact<=132)
    testing.expect(t,sample(&out,&atlas,{1-1.0/3-0.5,1.0/3,0.5})==0)
    for i in 0..<3 {
        raw:[32]byte
        copy(raw[:],out.vertices[36*i:][:32])
        testing.expect(t,transmute(Model_Vertex)raw==v[i])
    }
}
