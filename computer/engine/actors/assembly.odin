// The drawing is shared by factory-installed parts and the sockets left
// open by an assembly. Motion is relative to the authored joint frame.
package actors

import "core:math"
import "../../core/kv3"
import "../archive"
import "../props"
import "../source"
import "../csg"

@(private)
machined :: proc(dst: ^props.Batch, d: kv3.Document, drawing: int, seat: archive.Mount, paint: Point, depth: f32) -> string {
    size,_ := vector(d,"stock_mm",drawing)
    list := kv3.get(d,drawing,"features")
    if ok,err := drawing_plate(dst,d,drawing,list,size.xzy*10,seat,paint,depth); ok || err != "" { return err }
    // Side-entry sweeps are volumetric. They can leave material above
    // a cut and cannot be represented by a stack of axial profiles.
    // Use the same adaptive contour as the live mill.
    bank := make([]csg.Sample,6*1024)
    defer delete(bank)
    tool := f32(source.number(d,"endmill_r_mm",1,drawing)*10)
    s := csg.field(bank,{int(size.x*10),int(size.z*10),int(size.y*10)},max(1,tool))
    if len(s.nodes) == 0 { return "empty machine plate" }
    s.history = make([]csg.Stroke,archive.JOB_MOVES)
    defer delete(s.history)
    if list >= 0 {
        for i := list+1; i < d[list].next; i = d[i].next {
            if kv3.text(d,i,"op") == "sweep" {
                radius := source.number(d,"endmill_r_mm",0,drawing)
                a,b,valid := side_pass(d,i,size,{6400,6400,3200},radius)
                if !valid || !(radius > 0 && radius <= min(size.x,size.z)/2) { return "invalid mounted sweep" }
                csg.cut(&s,cast([3]f32)(a*10),cast([3]f32)(b*10),f32(radius*10),.Sphere)
                continue
            }
            pos := kv3.get(d,i,"pos_mm")
            if pos < 0 || d[pos].kind != .Vec2 { return "invalid mount feature" }
            p := d[pos].value.vector.xy*10
            z := -f32(source.number(d,"depth_mm",0,i)*10)
            switch kv3.text(d,i,"op") {
            case "bore","drill":
                a := [3]f32{f32(p.x),f32(p.y),z}
                csg.cut(&s,a,a,f32(source.number(d,"r_mm",0,i)*10))
            case "pocket","slot","contour":
                k := kv3.get(d,i,"size_mm")
                if k < 0 || d[k].kind != .Vec2 { return "invalid milled pocket" }
                half := d[k].value.vector.xy*5
                r := min(half.x,half.y)
                if r <= 0 { return "empty milled pocket" }
                // A contour pass followed by parallel clearing strokes.
                r = min(r,max(1,source.number(d,"endmill_r_mm",1,drawing)*10))
                n := clamp(int(math.ceil((half.y-r)*2/r)),1,512)
                for j in 0..=n {
                    y := f32(p.y+(half.y-r)*(2*f64(j)/f64(n)-1))
                    csg.cut(&s,{f32(p.x-half.x+r),y,z},{f32(p.x+half.x-r),y,z},f32(r))
                }
            case: return "unsupported mounted feature"
            }
        }
    }
    surface := csg.Surface{cells=make([]u32,len(bank)),vertices=make([]csg.Dual,len(bank))}
    defer delete(surface.cells)
    defer delete(surface.vertices)
    csg.refine(&s)
    vertices := make([]csg.Dual,65535)
    faces := make([][4]u16,len(vertices)*2)
    tree := make([]csg.Octant,len(bank)+8*len(vertices))
    local := make([]csg.Stroke,s.used)
    defer delete(vertices)
    defer delete(faces)
    defer delete(tree)
    defer delete(local)
    result,ok := csg.adaptive(&s,&surface,tree,local,vertices,faces)
    if !ok { return "mount tessellation too complex" }
    plates(dst,result,seat,paint,depth)
    return ""
}

@(private)
assemble :: proc(c: Cabinet, a: ^Actor, src: Input, base: f64, fit: ^Gantry_Fit) -> string {
    d := src.rule
    mounts,drawings := kv3.get(d,0,"mounts"),kv3.get(d,0,"drawings")
    frames := kv3.get(d,0,"frames")
    if mounts < 0 || drawings < 0 || frames < 0 { return "missing machine drawings" }
    vacant: map[string]bool
    for kind in ([?]string{"vacant","removable"}) {
        list := kv3.get(src.brush,0,kind)
        if list < 0 { continue }
        if src.brush[list].kind != .Array { return "expected assembly slot names" }
        for j := list+1; j < src.brush[list].next; j = src.brush[j].next {
            id,ok := kv3.as_string(src.brush,j)
            if !ok || id == "" || id in vacant { return "bad assembly slot" }
            vacant[id] = kind == "vacant"
        }
    }
    finishes: map[u32]bool
    defer delete(finishes)
    finishes[c.stock] = true
    for i := mounts+1; i < d[mounts].next; i = d[i].next {
        drawing := kv3.get(d,drawings,kv3.text(d,i,"part"))
        frame := kv3.get(d,frames,kv3.text(d,i,"group"))
        if drawing < 0 || frame < 0 { return "missing machine frame or drawing" }
        code := kv3.text(d,drawing,"code")
        if len(code) == 0 || len(code) >= archive.PART_CODE { return "invalid part code" }
        pos,ok := vector(d,"pos_mm",i)
        if !ok { return "missing mount position" }
        rot,_ := vector(d,"rot_deg",i)
        offset,_ := vector(d,"pos_mm",frame)
        size,valid := vector(d,"stock_mm",drawing)
        if !valid || min(size.x,size.y,size.z) <= 0 || max(size.x,size.y,size.z) > 3200 { return "invalid plate dimensions" }
        scale := source.number(d,"scale",source.number(d,"world_scale",1),frame)*0.001
        if !(scale > 0 && scale < 1) { return "invalid mount scale" }
        surface := drawing_surface(src,drawing,i)
        seat := archive.Mount{paint=cast([3]f32)surface.tint,density=surface.density}
        copy(seat.code[:],code)
        switch kv3.text(d,frame,"motion") {
        case "":
        case "bridge": seat.channel = archive.GANTRY
        case "carriage": seat.channel = archive.CARRIAGE
        case "tool": seat.channel = archive.TOOL
        case: return "unknown machine joint"
        }
        for axis,k in props.Axes {
            seat.basis[k] = cast([3]f32)(source.rotate(source.rotate(axis,rot),c.rotation)*(scale/10))
        }
        p := Point{0,base,0}+(offset+pos+source.rotate({0,size.y*0.5,0},rot))*scale
        if why := measure_mount(fit,d,i,drawing,p-Point{0,size.y*0.5*scale,0},size,rot,scale,seat.channel); why!="" { return why }
        seat.origin = cast([3]f32)(place(c,p))
        slot := kv3.text(d,i,"slot")
        if source.flag(d,"optional",false,i) && !(slot in vacant) { continue }
        seat.size = cast([3]f32)(size.xzy*10)
        if pattern,fastened := vector(d,"bolt_pattern_mm",i); fastened {
            if !(slot in vacant) || !vacant[slot] || min(pattern.x,pattern.y) <= 2*pattern.z ||
               pattern.z <= 0 || pattern.x+2*pattern.z >= size.x || pattern.y+2*pattern.z >= size.z {
                return "invalid bolt pattern or occupied mount"
            }
            seat.bolts = cast([3]f32)(pattern*10)
        }
        // Keep each machine frame together, including stationary plates.
        owner := c.slot|(seat.channel<<16)
        if empty,serviceable := vacant[slot]; serviceable {
            delete_key(&vacant,slot)
            // Reserve one mutable draw per distinct finish shared by loose pieces.
            if surface.tile not_in finishes {
                finishes[surface.tile] = true
                props.block(c.builder,c.slot|(archive.SCRAP<<16),c.origin,{0.01,0.01,0.01},surface.tint,c.rotation,tile=surface.tile)
            }
            channel := archive.FITTED+u32(len(a.peripheral.seats))
            owner = c.slot|(channel<<16)
            if kv3.text(d,i,"display_pocket")!="" { seat.channel |= archive.DISPLAY_MOUNT }
            if !empty { seat.channel |= archive.FACTORY_PART }
            append(&a.peripheral.seats,seat)
        } else if seat.channel == 0 {
            contact_box(c,Point{0,base,0}+(offset+pos)*scale,size*scale,rot)
        }
        depth := seat.size.z if surface.tile & archive.UV_FINISH != 0 else 0
        if err := machined(props.batch(c.builder,owner,surface.tile),d,drawing,seat,surface.tint,depth); err != "" { return err }
    }
    if len(vacant) != 0 { return "unknown vacant mount" }
    a.flags |= u32(len(a.peripheral.seats))<<8
    return ""
}
