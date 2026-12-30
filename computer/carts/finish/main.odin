package finish

import "computer:draw"
import "core:slice"
import cp "computer:checkpoint"
import le "core:encoding/endian"
import fe "computer:posix"
import "computer:pins"

COAT_IMAGE :: 1

FUSED :: false
DEFAULTS :: [4]f32{1,0.6,1,0}
COUNT :: 4 when FUSED else 3

@(export)
fe_cart_parameter :: proc "c" (schema,index:u32) -> u32 {
    context=fe.guest_context()
    when FUSED {
        if schema==pins.RGB && index==0 { return pins.VALID | u32(controls.w) }
    }
    if schema!=pins.COAT || index!=0 { return 0 }
    return pins.VALID | pins.pack_finish(controls.xyz)
}

foreign import memory "footbag.o"
foreign memory {
    fe_wasm_arena :: proc "c"(bytes:u32) -> rawptr ---
}

// Keep the displayed revision intact until the next complete message arrives.
graph, pending: []pins.Row
received: u32
graph_dirty,stock_target: bool
plate_mode:u32

accept_field :: proc(src:[]byte) {
    i,row,ok:=pins.unpacket(src)
    if !ok { return }
    if i&pins.PARAMETER!=0 {
        j:=i&~pins.PARAMETER
        if len(pending)!=0 || j>=u32(len(graph)) { return }
        old:=graph[j]
        for k in 0..<4 { if old[k]!=row[k] { return } }
        graph[j]=row
        if j!=0 && !pins.valid_row(graph,int(j)) { graph[j]=old; return }
        graph_dirty=true
        return
    }
    if i==0 {
        pending=nil
        count:=row[1]
        if row[0]!=pins.FIELD_TAG || count<2 || count>caps_edge ||
           count>u32(max(i32))/(2*size_of(pins.Row)) { return }
        offset:=u32(len(graph))
        base:=fe_wasm_arena((offset+count)*size_of(pins.Row))
        if base==nil { return }
        pending=(cast([^]pins.Row)base)[offset:offset+count]
        received=0
    }
    if i!=received || i>=u32(len(pending)) { pending=nil; return }
    pending[i]=row
    received+=1
    if received==u32(len(pending)) {
        for j in 1..<len(pending) { if !pins.valid_row(pending,j) { pending=nil; return } }
        graph=(cast([^]pins.Row)fe_wasm_arena(0))[:len(pending)]
        copy(graph,pending)
        pending=nil
        graph_dirty=true
    }
}

caps_edge:u32
pigment: u32
size,down: [2]f32
controls: [4]f32
upload, dragging, moved: bool

@(export)
fe_cart_init :: proc "c" (host: fe.Host) -> fe.Error {
    context = fe.guest_context()
    caps,err := fe.display_caps(host)
    caps_edge=caps.max_texture_edge
    graph,pending=nil,nil
    stock_target=false
    plate_mode=max(u32)
    size = {f32(caps.display_width),f32(caps.display_height)}
    when !FUSED {
        pigment=0
        if _,issue:=fe.file_size(host,"mnt/inputs"); issue==.None {
            pigment = fe.named_input(host,"image:pigment") or_return
        }
    }
    controls = DEFAULTS
    upload = true
    saved: [4*COUNT]u8
    if cp.load(host,&fields,&saved)>0 {
        v: [4]f32
        for &n,i in v[:COUNT] { n,_ = le.get_f32(saved[4*i:],.Little) }
        if (v.x==1 || v.x==2 || v.x==3) && v.y>=0 && v.y<=1 && v.z>=0.4 && v.z<=2.4 && v.w>=0 && v.w<=16777215 { controls = v }
    }
    return err
}

@(export)
fe_cart_destroy :: proc "c" () {}

@(export)
fe_cart_tick :: proc "c" (host: fe.Host, rx: [^]u8, n: u32, tx: [^]u8, capacity: u32) -> i32 {
    return draw.tick(host,rx,n,tx,capacity,frame)
}

frame :: proc "contextless" (host: fe.Host, rx: [^]u8, n, dt: u32, r: draw.Ring) -> fe.Error {
    context = fe.guest_context()
    for cursor := u32(fe.RX_HEADER_BYTES); cursor < n; {
        ev: fe.Event
        fe.next_event(rx[:n],&cursor,&ev) or_return
        if ev.tag == .Viewport { size = {f32(ev.u[0]),f32(ev.u[1])} }
        if ev.tag==.Text { accept_field(rx[ev.off:ev.off+ev.len]) }
        when FUSED {
            if ev.tag==.Text {
                if v,ok:=pins.coating(rx[ev.off:ev.off+ev.len]); ok { controls=v }
            }
        }
        if ev.tag != .Pointer || min(size.x,size.y)<=0 { continue }
        p := fe.pointer(&ev)
        if p.kind == 1 && p.buttons&1 != 0 { down,dragging,moved = {p.x,p.y},true,false }
        if dragging && p.kind==0 && (moved || abs(p.x-down.x)+abs(p.y-down.y)>3) {
            moved = true
            controls.y = clamp(p.x/size.x,0,1)
            controls.z = 0.4+clamp(p.y/size.y,0,1)*2
        }
        if dragging && p.kind == 2 && !moved { controls.x = 3 if controls.x==1 else 2 if controls.x==3 else 1 }
        if p.kind == 2 || p.kind == 4 { dragging = false }
    }
    cam := draw.Camera{fov_deg=70,near_z=0.1,far_z=10}
    draw.camera(r,&cam) or_return
    if upload {
        quad := [4]draw.Vertex{
            {{-1,-1,0},{0,0,1},{0,1},0xffffffff},
            {{1,-1,0},{0,0,1},{1,1},0xffffffff},
            {{1,1,0},{0,0,1},{1,0},0xffffffff},
            {{-1,1,0},{0,0,1},{0,0},0xffffffff},
        }
        indices := [6]u32{0,1,2,0,2,3}
        draw.mesh(r,1,quad[:],indices[:]) or_return
        upload = false
    }
    if len(graph)>0 {
        if stock_target {
            draw.release_texture(r,COAT_IMAGE) or_return
            stock_target=false
        }
        if graph_dirty {
            space,_:=draw.tail(r)
            packet,data:=draw.texture_packet(space,COAT_IMAGE,pins.FIELD_WIDTH,u32(len(graph)))
            if len(data)==0 { return .Overflow }
            copy(data,slice.reinterpret([]byte,graph))
            draw.submit(r,.Texture,packet) or_return
            graph_dirty=false
        }
        mode:=graph[0][4]>>24
        if plate_mode!=mode {
            plate_mesh(r,mode) or_return
            plate_mode=mode
        }
        draw.mesh_program(r,1,{},{1,0,1,0}) or_return
        batch,ok:=draw.begin(r,1,1,COAT_IMAGE,{.Linear})
        if !ok { return .Overflow }
        draw.push(&batch,draw.instance({}))
        return draw.finish(&batch)
    }
    draw.mesh_target(r,{COAT_IMAGE,3,1,.RGBA8,1},1) or_return
    stock_target=true
    binding := controls
    binding.x = -binding.x
    render(r,binding) or_return
    return render(r,controls)
}

// The opening is an actual hole. Coordinates come from the parent plate,
// so a different split cannot move the grain.
plate_mesh :: proc(r:draw.Ring,mode:u32) -> fe.Error {
    rects:[4][4]f32
    rects[0]={0,0,1,1}
    count:=1
    if mode&2!=0 {
        rects={{0,0,1,0.41},{0,0.59,1,1},{0,0.41,0.275,0.59},{0.725,0.41,1,0.59}}
        count=4
    }
    vertices:[24]draw.Vertex
    indices:[24]u32
    n:=0
    for box in rects[:count] {
        for corner,j in ([6]int{0,1,2,0,2,3}) {
            u:=box[2] if corner==1 || corner==2 else box[0]
            v:=box[3] if corner<2 else box[1]
            x:=(2*u-1)*(0.62 if mode&4!=0 else 1.0)
            vertices[n]={{x,1-2*v,0},{0,0,1},{(x+1)*0.5,v},u32(255)<<u32(8*(j%3))}
            indices[n]=u32(n)
            n+=1
        }
    }
    return draw.mesh(r,1,vertices[:n],indices[:n])
}

render :: proc(r:draw.Ring,args:[4]f32) -> fe.Error {
    draw.mesh_program(r,1,{},args) or_return
    flags := draw.Options{.Linear}
    if pigment!=0 { flags += {.Input} }
    batch,ok := draw.begin(r,1,1,0 if FUSED else pigment,flags)
    if !ok { return .Overflow }
    draw.push(&batch,draw.instance({}))
    return draw.finish(&batch)
}

fields := [?]cp.Field{{1,.F32,COUNT,0}}

@(export)
fe_cart_checkpoint :: proc "c" (out: [^]u8, capacity: u32) -> i32 {
    context = fe.guest_context()
    payload: [4*COUNT]u8
    for n,i in controls[:COUNT] { le.put_f32(payload[4*i:],.Little,n) }
    return cp.save(out,capacity,fields[:],payload[:])
}
