package compiler

import la "core:math/linalg"
import "core:slice"
import "../source"
import "../wear"
import "../world"

@(private="file")
model_triangle :: proc(g:^Model_Inst_Group, pl:Model_Placement, ids:[]u32, key:wear.Key) -> (vertices:[3]wear.Model_Vertex, face:wear.Triangle) {
    p:[3]wear.Vec
    orientation:wear.Vec
    for idx,i in ids {
        bytes:[32]byte
        copy(bytes[:],g.vertices[int(idx)*36:][:32])
        v:=transmute(wear.Model_Vertex)bytes
        vertices[i]=v
        a:=cast([3]f64)v.local*pl.scale
        n:=cast([3]f64)v.normal
        for scale,k in pl.scale { if scale!=0 { n[k]/=scale } }
        if pl.has_rot { a,n=source.rotate(a,pl.rot),source.rotate(n,pl.rot) }
        p[i]=wear.Vec(a+pl.pos)
        orientation+=wear.Vec(n)
    }
    normal:=la.cross(p[1]-p[0],p[2]-p[0])
    if la.length2(normal)>1e-20 { normal=la.normalize(normal) }
    if la.dot(normal,orientation)<0 { normal = -normal }
    return vertices,wear.triangle(p,normal,key)
}

// The surface editor can change a finish without moving any geometry.
// Retain a single immutable bake until its model or support inputs change.
Model_Finishes :: struct {
    inputs: []Model_Inst_Group,
    supports: [dynamic]byte,
    output: [dynamic]^Model_Inst_Group,
    width: u32,
    mask: []byte,
}

@(private="file")
unchanged :: proc(b:^Build, prior:^Model_Finishes) -> bool {
    if len(prior.inputs)!=len(b.model_group_order) { return false }
    for key,i in b.model_group_order {
        g:=b.model_groups[key]
        prev:=&prior.inputs[i]
        if g.wear!=prev.wear || g.tex!=prev.tex || !slice.equal(prev.placements[:],g.placements[:]) ||
           !slice.equal(prev.vertices,g.vertices) || !slice.equal(prev.indices,g.indices) { return false }
    }
    at:=0
    for e in b.edits {
        n:=int(e.count)*48
        if at+n>len(prior.supports) || !slice.equal(b.contacts[48*e.start:][:n],prior.supports[at:][:n]) { return false }
        at+=n
    }
    return at==len(prior.supports)
}

@(private)
model_finishes :: proc(b:^Build) -> (groups:[dynamic]^Model_Inst_Group, err:string) {
    if b.input==nil || !b.input.preview { return bake_models(b) }
    if p:=b.old.finishes; p!=nil && unchanged(b,&p.value) {
        b.next.finishes=share(p)
        b.room.wear,b.room.wear_width=p.value.mask,p.value.width
        return p.value.output,""
    }
    groups,err=bake_models(b)
    if err!="" || len(b.room.wear)==0 { return }
    page:=create(Model_Finishes,b.permanent)
    b.next.finishes=page
    context.allocator=allocator(page)
    saved:=&page.value
    clone :: proc(g:^Model_Inst_Group) -> Model_Inst_Group {
        copy:=Model_Inst_Group{wear=g.wear,tex=g.tex,vertices=slice.clone(g.vertices),indices=slice.clone(g.indices)}
        append(&copy.placements,..g.placements[:])
        return copy
    }
    saved.inputs=make([]Model_Inst_Group,len(b.model_group_order))
    for key,i in b.model_group_order { saved.inputs[i]=clone(b.model_groups[key]) }
    for e in b.edits { append(&saved.supports,..b.contacts[48*e.start:][:48*e.count]) }
    for g in groups {
        dst:=new(Model_Inst_Group)
        dst^=clone(g)
        append(&saved.output,dst)
    }
    saved.mask,saved.width=slice.clone(b.room.wear),b.room.wear_width
    return
}

// Keep world-space intersections separate for each placement. Identical
// masks can still share a prototype, including the indirect draw path.
@(private="file")
bake_models :: proc(b:^Build) -> (groups:[dynamic]^Model_Inst_Group, err:string) {
    tris:[dynamic]wear.Triangle
    defer delete(tris)
    enabled:=false
    for key in b.model_group_order {
        g:=b.model_groups[key]
        enabled=enabled || g.wear
        if len(g.indices)%3!=0 { return nil,"incomplete model triangle" }
        for id in g.indices { if int(id)>=len(g.vertices)/36 { return nil,"invalid model vertex index" } }
    }
    if !enabled {
        for key in b.model_group_order { append(&groups,b.model_groups[key]) }
        return
    }
    for key,i in b.model_group_order {
        g:=b.model_groups[key]
        for pl,j in g.placements {
            target:=wear.Key{u32(i+1),u32(j+1)} if g.wear else wear.Key{}
            for k:=0; k<len(g.indices); k+=3 {
                _,t:=model_triangle(g,pl,g.indices[k:][:3],target)
                if la.length2(t.n)>0.5 { append(&tris,t) }
            }
        }
    }
    // Editable room surfaces supply support planes. Never use model
    // collision boxes here, they enclose empty space between legs.
    for e in b.edits {
        for k in e.start..<e.start+e.count {
            raw:[48]byte
            copy(raw[:],b.contacts[48*k:][:48])
            v:=transmute([4]wear.Vec)raw
            append(&tris,wear.triangle({v[0],v[1],v[2]},v[3],{}))
        }
    }
    dispatch:=world.Dispatch{} if b.input==nil else b.input.dispatch
    all:=model_seams(tris[:],dispatch)
    defer delete(all)
    lists:map[wear.Key][dynamic]wear.Seam
    defer delete(lists)
    atlas:=wear.Atlas{width=1024}
    defer delete(atlas.shelves)
    defer delete(atlas.scratch)
    defer {
        for key in atlas.charts { delete(key) }
        delete(atlas.charts)
    }
    // Reserve a neutral sample for faces with no neighbouring seams.
    resize(&atlas.pixels,atlas.width)
    for s in all {
        row:=lists[s.key]
        append(&row,s)
        lists[s.key]=row
    }
    for key,i in b.model_group_order {
        g:=b.model_groups[key]
        if !g.wear { append(&groups,g); continue }
        first:=len(groups)
        for pl,j in g.placements {
            seams:=lists[wear.Key{u32(i+1),u32(j+1)}]
            defer delete(seams)
            scratch:=make([]wear.Seam,len(seams))
            defer delete(scratch)
            out:wear.Model_Output
            defer delete(out.lookup)
            for k:=0; k<len(g.indices); k+=3 {
                v,t:=model_triangle(g,pl,g.indices[k:][:3],{})
                if !wear.model_face(&atlas,&out,v,t,seams[:],scratch,112) {
                    return nil,"model wear atlas exceeds UV2 range"
                }
            }
            match:^Model_Inst_Group
            for candidate in groups[first:] {
                if slice.equal(candidate.vertices,out.vertices[:]) && slice.equal(candidate.indices,out.indices[:]) {
                    match=candidate
                    break
                }
            }
            if match==nil {
                match=new(Model_Inst_Group)
                match.tex,match.wear=g.tex,true
                match.vertices,match.indices=out.vertices[:],out.indices[:]
                append(&groups,match)
            } else {
                delete(out.vertices)
                delete(out.indices)
            }
            append(&match.placements,pl)
        }
    }
    b.room.wear=atlas.pixels[:]
    b.room.wear_width=u32(atlas.width)
    return
}

// Compute disjoint output ranges before filling them. Preserve sweep order
// because equal-distance seams use the first matching finish.
@(private)
model_seams :: proc(tris:[]wear.Triangle, dispatch:world.Dispatch) -> []wear.Seam {
    Grain :: 128
    Work :: struct { tris:[]wear.Triangle, offsets:[]int, seams:[]wear.Seam }
    sweep :: proc(ctx:rawptr, first,last:int) {
        work:=cast(^Work)ctx
        for j in first..<last {
            lo:=j*Grain
            hi:=min(lo+Grain,len(work.tris))
            if work.seams==nil {
                work.offsets[j+1]=wear.collect_range(work.tris,lo,hi,nil)
            } else {
                out:=work.seams[work.offsets[j]:work.offsets[j+1]]
                if len(out)>0 { wear.collect_range(work.tris,lo,hi,out) }
            }
        }
    }
    slice.sort_by(tris,wear.before)
    n:=(len(tris)+Grain-1)/Grain
    work:=Work{tris=tris,offsets=make([]int,n+1)}
    defer delete(work.offsets)
    world.parallel(dispatch,&work,n,1,sweep)
    for j in 0..<n { work.offsets[j+1]+=work.offsets[j] }
    if work.offsets[n]==0 {return nil}
    work.seams=make([]wear.Seam,work.offsets[n])
    world.parallel(dispatch,&work,n,1,sweep)
    return work.seams
}
