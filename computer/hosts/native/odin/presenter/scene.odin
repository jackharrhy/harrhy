// One tree per desktop. Sibling images and nested displays stay on the
// same queue. A lease change retires every resource belonging to that pane.
package presenter

import d "../device"
import g "../graphics"
import "../residency"
import session "../../../../shared/session"
import "core:slice"
import w "vendor:wgpu"
import "core:math"
import "base:runtime"

PORTS :: session.PORTS
ROOT :: PORTS

// Borrowed for the duration of present. The caller supplies only immutable
// recordings and host scanouts. GPU objects never cross the session ABI.
Input :: struct {
    recording: ^g.Submission,
    programs: []d.Source_Code,
    rgba: []byte,
    raster, size, key: [2]u32,
    feeds: []u32,
    room_image: u32,
    code:^Live_Source,
    stock:[]d.Source_Code,
    payload: u32,
    explicit, post, present, dirty, running: bool,
    actual: [2]u32,
    usage: residency.Usage,
    download: u64,
}
Frame :: struct {
    slots: []Input,
    nested: ^Frame,
    owner: [3]u32,
    pixels: [2]u32,
    dpr, dirty, background, visible: u32,
    game, ready: bool,
    outputs:[dynamic]u32,

    scan: session.Scanout,
}
Tree :: struct {
    panes: [dynamic]d.Pane,
    keys: [dynamic][2]u32,
    feeds: [dynamic][dynamic]u32,
    views: [dynamic]w.TextureView,
    nested: ^Tree,
    owner: [3]u32,
    display, post: d.Image,
    splash: d.Canvas,
}

close_tree :: proc(t: ^Tree) {
    for &pane in t.panes { d.close_pane(&pane) }
    for feeds in t.feeds { delete(feeds) }
    delete(t.views)
    delete(t.panes); delete(t.keys); delete(t.feeds)
    close_nested(t)
    d.release(&t.post)
    d.close_canvas(&t.splash)
}

close_nested :: proc(t: ^Tree) {
    if t.nested!=nil { close_tree(t.nested); free(t.nested); t.nested=nil }
    d.release(&t.display)
}

ensure :: proc(gpu: ^d.Device, image: ^d.Image, size: [2]u32, format: w.TextureFormat) -> bool {
    if image.view!=nil && image.size==size && image.format==format { return true }
    next := d.image(gpu,size,format,{.RenderAttachment,.TextureBinding,.CopySrc,.CopyDst})
    if next.view==nil { return false }
    d.release(image)
    image^ = next
    return true
}

scanout :: proc(gpu: ^d.Device, image: ^d.Image, input: ^Input) -> bool {
    return ensure(gpu,image,input.raster,.RGBA8Unorm) && d.upload(gpu,image^,{},input.raster,input.rgba)
}

source :: proc(img: ^d.Image, key: [2]u32) -> d.Source {
    return {key=key,view=img.view,linear_view=img.srgb,size=img.size}
}

// POST and saved posters share the ordinary compositor's pixel transform.
fit :: proc(h: ^Host, c: ^d.Canvas, enc: w.CommandEncoder, dst, src: ^d.Image, dpr: u32, linear: bool) -> bool {
    logical: [2]u32
    for &n,i in logical { n=max(64,u32((u64(dst.size[i])*100+u64(dpr)/2)/u64(dpr))) }
    scale := min(f32(logical.x)/f32(src.size.x),f32(logical.y)/f32(src.size.y))
    inner := logical
    if !linear { for &n,i in inner { n = min(logical[i],u32(math.round(f32(src.size[i])*scale))) } }
    op := g.Composite{
        handle=1,epoch=1,src_w=src.size.x,src_h=src.size.y,
        dst_x=i32((logical.x-inner.x)/2),dst_y=i32((logical.y-inner.y)/2),
        dst_w=inner.x,dst_h=inner.y,clip_w=logical.x,clip_h=logical.y,filter=g.IMPORT|u32(linear),
    }
    scene := g.Scene{dirty=true,ops={{.Surface,0}},composites={op}}
    if !d.update_canvas(c,&h.screen.gpu,&h.programs,&scene) { return false }
    _,ok := d.paint_canvas(c,&h.screen.gpu,&h.programs,enc,dst^,logical,dpr,imports={source(src,{1,1})})
    return ok
}

update :: proc(h: ^Host, pane: ^d.Pane, enc: w.CommandEncoder, input: ^Input, dpr, paper: u32,
               feeds: []w.TextureView, output: ^d.Image = nil, imports: []d.Source = nil,
               repaint := false, visible: ^u32 = nil, layouts: [2][]byte = {}) -> bool {
    gpu := &h.screen.gpu
    if input.recording==nil { return false }
    if !repaint && len(input.programs)>0 {
        if ok,msg := d.install(&pane.bank.library,gpu,&h.programs,input.programs,h.error[:]); !ok {
            h.used=len(msg)
            return false
        }
    }
    if input.post || len(input.rgba)>0 && !input.recording.world && !input.explicit {
        return scanout(gpu,&pane.target,input)
    }
    when CANVAS_COMPILER {
        specialise(h,pane,input,layouts,repaint)
        if input.code!=nil || pane.writer!={} {patched_bento(h,pane,input)}
        else {watch_bento(h,pane)}
    }
    if !d.update_pane(pane,gpu,&h.programs,enc,input.recording,input.size,dpr,input.explicit,imports,
                       output=output,inputs=feeds,clear=paper,repaint=repaint,visible=visible) { return false }
    input.usage = pane.textures.pages.usage
    return true
}

size_tree :: proc(t: ^Tree, n: int) {
    if len(t.panes)==n+1 { return }
    root: d.Pane
    if len(t.panes)>0 {
        root=pop(&t.panes)
        for len(t.panes)>n {
            old:=pop(&t.panes)
            d.close_pane(&old)
        }
    }
    resize(&t.panes,n+1)
    t.panes[n]=root
    resize(&t.keys,n)
    for len(t.feeds)>n { delete(pop(&t.feeds)) }
    resize(&t.feeds,n)
}

compose :: proc(h: ^Host, t: ^Tree, f: ^Frame, enc: w.CommandEncoder, dst: ^d.Image, world:^d.Pane=nil) -> bool {
    gpu := &h.screen.gpu
    if f.dpr==0 || min(f.pixels.x,f.pixels.y)==0 { return false }
    if len(f.slots)==0 { return false }
    size_tree(t,len(f.slots)-1)
    if t.owner!=f.owner || f.nested==nil && t.nested!=nil {
        close_nested(t)
        t.owner=f.owner
    }
    if f.nested!=nil {
        if t.nested==nil { t.nested=new(Tree) }
        if f.nested.dirty!=0 || t.display.size!=f.nested.pixels {
            // Previous completed world frame. Take only the selected color view.
            parent:=&t.panes[len(t.keys)] if f.game else nil
            if !ensure(gpu,&t.display,f.nested.pixels,.BGRA8Unorm) ||
               !compose(h,t.nested,f.nested,enc,&t.display,parent) { return false }
        }
    }
    for &key,i in t.keys {
        input := &f.slots[i]
        if input.key.x!=key.x || input.present && input.key!=key {
            clear(&t.feeds[i])
            d.close_pane(&t.panes[i])
            key = {}
        }
    }
    // Render dependencies before dependants even when the ports were opened
    // in reverse order. Repaint retained consumers without replaying uploads.
    scratch := make([]bool,2*len(t.keys))
    defer delete(scratch)
    done,changed := scratch[:len(t.keys)],scratch[len(t.keys):]
    for remaining := len(t.keys); remaining > 0; {
        before := remaining
        for &key,i in t.keys {
            if done[i] { continue }
            slot := &f.slots[i]
            if !slot.present || slot.key.x==0 { done[i]=true; remaining-=1; continue }
            nested := f.nested!=nil && t.owner==([3]u32{u32(i),slot.key.x,slot.key.y})
            redraw := !slice.equal(slot.feeds,t.feeds[i][:]) || nested && f.nested.dirty!=0
            wait := false
            resize(&t.views,len(slot.feeds)+int(nested))
            views := t.views[:]
            for &v in views { v = nil }
            if world!=nil && slot.room_image!=0 && len(views)>0 {
                img:=world.textures.images[slot.room_image]
                if img.format==.RGBA8Unorm {views[0]=img.view}
                redraw=true
            }
            layouts: [2][]byte
            for id,j in slot.feeds {
                if id==0 { continue }
                for &other,k in f.slots[:len(f.slots)-1] {
                    if other.key.x!=id || !other.present { continue }
                    if !done[k] { wait=true; break }
                    if other.payload!=0 {
                        payload := t.panes[k].textures.images[other.payload]
                        // Only ordinary sampleable 2D images have both views.
                        // Export the raw bytes, without sRGB conversion.
                        if payload.format == .RGBA8Unorm && payload.srgb != nil {
                            views[j] = payload.view
                            if j<len(layouts) { layouts[j] = t.panes[k].export_layout }
                        }
                    } else {
                        views[j] = t.panes[k].target.view
                    }
                    redraw = redraw || changed[k]
                    break
                }
            }
            if wait { continue }
            done[i]=true
            remaining-=1
            dirty := slot.dirty
            if !dirty && !redraw { continue }
            if nested { views[len(slot.feeds)]=t.display.view }
            pane := &t.panes[i]
            if !update(h,pane,enc,slot,f.dpr,f.background,views,repaint=!dirty,layouts=layouts) { return false }
            key,slot.actual = slot.key,pane.target.size
            changed[i] = true
            resize(&t.feeds[i],len(slot.feeds))
            copy(t.feeds[i][:],slot.feeds)
        }
        if before==remaining { return false }
    }
    imports := make([]d.Source,len(t.keys))
    defer delete(imports)
    for key,i in t.keys { imports[i]=source(&t.panes[i].target,key) }
    root := &f.slots[len(t.keys)]
    dirty := f.dirty&session.ROOT!=0 && root.present
    if dirty && root.post && !scanout(gpu,&t.post,root) { return false }
    if dirty && !root.post { d.release(&t.post) }
    if t.post.view!=nil { return fit(h,&t.splash,enc,dst,&t.post,f.dpr,false) }
    if root.recording==nil { return false }
    root.size = f.pixels
    if f.game && root.present && !root.post {
        // A texture-only root needs the same scanout as a child pane.
        // Keep its native extent and fit it to the output on expose.
        pane := &t.panes[len(t.keys)]
        recording := root.recording
        if !pane.world && !root.explicit && !recording.world &&
           len(recording.rgba_uploads)+len(recording.indexed_uploads)>0 {
            if dirty && !update(h,pane,enc,root,f.dpr,f.background,nil) { return false }
            f.visible=1
            return fit(h,&t.splash,enc,dst,&pane.target,f.dpr,false)
        }
        clear(&t.views)
        append(&t.views,t.display.view)
        if f.nested!=nil && t.nested!=nil {
            for handle in f.nested.outputs {
                view:w.TextureView
                i:=int(handle)-1
                if i>=0 && i<len(t.nested.keys) && t.nested.keys[i]==f.nested.slots[i].key {
                    view=t.nested.panes[i].target.view
                }
                append(&t.views,view)
            }
        }
        if !update(h,pane,enc,root,f.dpr,0xffc6bca3,t.views[:],
                   output=dst,repaint=!dirty) { return false }
        f.visible=1
        return true
    }
    return update(h,&t.panes[len(t.keys)],enc,root,f.dpr,f.background,nil,output=dst,
                  imports=imports[:],repaint=!dirty,visible=&f.visible)
}

observe :: proc(f: ^Frame) {
    if f.scan.limit == 0 { return }
    // An explicit desktop route can frame the canvas with every child offscreen.
    if f.scan.root_only {
        root := &f.slots[len(f.slots)-1]
        live := u32(root.present && !root.post && root.recording!=nil)
        session.observe(&f.scan,1,live,live,f.dirty,false,f.ready)
        return
    }
    requested,live: u32
    for &slot in f.slots[:len(f.slots)-1] {
        if slot.key.x == 0 { continue }
        requested += 1
        if slot.present && !slot.post && slot.running { live += 1 }
    }
    session.observe(&f.scan,requested,live,f.visible,f.dirty,f.game,f.ready)
}

submitted :: proc(h: ^Host, t: ^Tree, f: ^Frame) {
    if t.nested!=nil && f.nested!=nil { submitted(h,t.nested,f.nested) }
    for &pane,i in t.panes {
        f.slots[i].download=enqueue(h,d.start_download(&h.screen.gpu,&pane.bank))
    }
}

@(export)
fb_gpu_poster :: proc "c"(h: ^Host, port: u32, key: ^[2]u32, size: ^[2]u32) -> u64 {
    context = runtime.default_context()
    if int(port)>=len(h.desktop.keys) || h.desktop.keys[port]!=key^ { return 0 }
    src := &h.desktop.panes[port].target
    if src.format!=.BGRA8Unorm { return 0 }
    scale := min(f32(1),960/f32(src.size.x),600/f32(src.size.y))
    for &n,i in size^ { n=max(1,u32(math.round(f32(src.size[i])*scale))) }
    gpu := &h.screen.gpu
    dst := d.image(gpu,size^,.BGRA8Unorm,{.RenderAttachment,.CopySrc})
    if dst.view==nil { return 0 }
    defer d.release(&dst)
    enc := w.DeviceCreateCommandEncoder(gpu.handle)
    if enc==nil { return 0 }
    defer w.CommandEncoderRelease(enc)
    canvas: d.Canvas
    defer d.close_canvas(&canvas)
    if !fit(h,&canvas,enc,&dst,src,100,true) { return 0 }
    r := d.Resources{pending=d.snapshot(gpu,enc,dst)}
    if r.pending==nil { return 0 }
    if !d.submit(gpu,enc) { d.release_download(gpu,r.pending); return 0 }
    return enqueue(h,d.start_download(gpu,&r))
}
