package device

import g "../graphics"
import w "vendor:wgpu"
import "core:time"

Pane :: struct {
    canvas: Canvas,
    bank: Resources,
    checked: time.Time,
    modified: []time.Time,
    writer:[2]u32,
    revision,editing_program:u32,
    triangles: Triangles,
    geometry: Geometry,
    textures: Textures,
    palette: Palette,
    target: Image,
    world: bool,
    export_layout, applied_layout: []byte,
    linked_layout: [2][]byte,
}

close_pane :: proc(pane: ^Pane) {
    delete(pane.modified)
    delete(pane.export_layout)
    delete(pane.applied_layout)
    for layout in pane.linked_layout { delete(layout) }
    close_resources(&pane.bank)
    close_canvas(&pane.canvas)
    close_triangles(&pane.triangles)
    close_geometry(&pane.geometry)
    close_textures(&pane.textures)
    retire(&pane.palette)
    release(&pane.target)
    pane^ = {}
}

@(private)
ensure :: proc(d: ^Device, target: ^Image, size: [2]u32, format: w.TextureFormat) -> bool {
    if target.view != nil && target.size == size && target.format == format { return true }
    next := image(d,size,format,{.TextureBinding,.RenderAttachment,.CopyDst,.CopySrc})
    if next.view == nil { return false }
    release(target)
    target^ = next
    return true
}

// Encode the committed pane. Texture handles and the retained display list
// survive a resize. No reference to a command or its bytes survives this call.
update_pane :: proc(pane: ^Pane, d: ^Device, p: ^Programs, enc: w.CommandEncoder, s: ^g.Submission,
                    requested: [2]u32, dpr: u32, explicit_images: bool = false,
                    imports: []Source = nil, fragments: []w.RenderPipeline = nil,
                    output: ^Image = nil, inputs: []w.TextureView = nil, clear := u32(0xff000000),
                    repaint := false, visible: ^u32 = nil) -> bool {
    if dpr == 0 || enc == nil || pane.bank.pending!=nil { return false }
    spall_scope("update_pane")
    size := requested
    edge := d.limits.maxTextureDimension2D
    if peak := max(size.x,size.y); output == nil && peak > edge {
        for &axis in size { axis = max(1,u32(u64(axis)*u64(edge)/u64(peak))) }
    }
    c,t,target := &pane.canvas,&pane.textures,&pane.target
    if output!=nil { target = output }
    world := s.world || explicit_images && len(s.rgba_uploads)+len(s.indexed_uploads)>0
    transfers:=g.transfer_only(s)
    if !repaint && !apply_surfaces(t,d,s) { d.failure="surface creation or upload failed"; return false }
    if !repaint && !transfers && !update_canvas(c,d,p,&s.scene,world) { d.failure="canvas update failed"; return false }
    defer if !repaint { retire_surfaces(t,s) }
    pane.world = pane.world || world
    if !pane.world && output==nil {
        if len(s.rgba_uploads)>0 {
            u := &s.rgba_uploads[len(s.rgba_uploads)-1]
            return ensure(d,target,u.size,.RGBA8Unorm) && upload(d,target^,{},u.size,u.rgba)
        }
        if len(s.indexed_uploads)>0 {
            u := &s.indexed_uploads[len(s.indexed_uploads)-1]
            return ensure(d,target,u.size,.BGRA8Unorm) &&
                   expand(&pane.palette,d,p,enc,target.view,u.size,u.indices,u.palette)
        }
    }
    if transfers && repaint { return true }
    if output==nil && !transfers && !ensure(d,target,size,.BGRA8Unorm) { d.failure="ensure failed"; return false }
    if pane.world {
        if !begin_queries(&pane.bank,d,s,repaint) { d.failure="begin_queries failed"; return false }
        geo := &pane.geometry
        geo.cursor = s.target_meshes if repaint else 0
        defer for len(geo.batches)>geo.cursor {
            drop_batch(&geo.batches[len(geo.batches)-1])
            pop(&geo.batches)
        }
        if s.has_camera { geo.camera,geo.has_camera = s.camera,true }
        if len(pane.bank.library.programs)>0 && !defaults(&pane.bank,d) { return false }
        if !repaint { pane.bank.used = 0 }
        defer if !repaint { trim_dispatches(&pane.bank) }
        if !repaint {
            spall_scope("upload_and_groups")
            for &u in s.mesh_uploads { if !write_mesh(geo,d,&u) { d.failure="write_mesh failed"; return false } }
            if !stage_buffers(&pane.bank,d,s.buffers) { d.failure="stage_buffers failed"; return false }
            if !stage_textures(t,d,p,enc,s) { d.failure="stage_textures failed"; return false }
            if !draw_triangles(geo,&pane.triangles,&pane.bank,d,p,enc,t,target^,s,inputs) { return false }
        }
        if transfers { return resolve_queries(&pane.bank,d,enc,s,repaint) }
        if !s.image_work || len(s.mesh_draws)>0 || s.has_camera && geo.cursor==0 || s.has_work {
            if !draw_meshes(&pane.geometry,&pane.bank,d,p,enc,t,target^,s,inputs,clear,repaint) { d.failure="draw_meshes failed"; return false }
        }
        if !resolve_queries(&pane.bank,d,enc,s,repaint) { d.failure="resolve_queries failed"; return false }
        if c.layers.draws == 0 { return true }
    }
    logical: [2]u32
    for &v,i in logical { v = max(64,u32((u64(size[i])*100+u64(dpr)/2)/u64(dpr))) }
    supplied := pane.bank.library.fragments if len(fragments)==0 else fragments
    shown,ok := paint_canvas(c,d,p,enc,target^,logical,dpr,t,imports,supplied,clear=!pane.world,rgba=clear,
                             lib=&pane.bank.library if len(fragments)==0 else nil)
    if !ok { d.failure="canvas paint failed" }
    if visible!=nil { visible^=shown }
    return ok
}
