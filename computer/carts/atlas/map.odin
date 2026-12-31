package atlas

import "core:math"
import v "computer:vector"

// Local paths and word-aligned UTF-8 labels from the tile worker.
Reader :: struct { data: []u32, bad: bool }

take :: proc(p:^Reader)->u32 {
    if len(p.data)==0 {p.bad=true; return 0}
    x:=p.data[0]
    p.data=p.data[1:]
    return x
}

scalar :: proc(p:^Reader)->f32 {
    x:=transmute(f32)take(p)
    if !(abs(x)<1e10) {p.bad=true; return 0}
    return x
}

count :: proc(p:^Reader)->int {
    x:=scalar(p)
    if x<0 || x>f32(len(p.data)) {p.bad=true; return 0}
    return int(x)
}

label :: proc(p:^Reader)->string {
    n:=take(p)
    if n>u32(len(p.data))*4 {p.bad=true;return ""}
    a:=(cast([^]byte)raw_data(p.data))[:n]
    p.data=p.data[(n+3)/4:]
    return string(a)
}

// Land, harbour, piers, footprints, footways, streets and arterial roads.
inks := [?]u32{0,0xff344434,0xff493420,0xff413b34,0xff56504b,0xff48423c,0xff706960,0xffae9c86}

map_layers :: proc(b:v.Canvas,p:^Reader,cx,cy,zoom,span:f32) {
    ratio:=f32(pixels(cam.zoom)/pixels(base[2]))
    weight:=math.pow(f32(2),clamp(zoom-17,-3,2))
    ox:=cx+f32((base[0]-cam.pos.x)*pixels(cam.zoom))
    oy:=cy+f32((base[1]-cam.pos.y)*pixels(cam.zoom))
    paths,labels:=count(p),count(p)
    for _ in 0..<paths {
        style,rings:=count(p),count(p)
        if style<1 || style>=len(inks) {p.bad=true;return}
        area:=style<5
        if area {v.shape_begin(b,0)}
        for _ in 0..<rings {
            n:=count(p)
            if n<2 || n>len(p.data)/2 {p.bad=true;return}
            x,y:=scalar(p)*ratio+ox,scalar(p)*ratio+oy
            if area {v.move_to(b,x,y)}
            for _ in 1..<n {
                u,w:=scalar(p)*ratio+ox,scalar(p)*ratio+oy
                if area {v.line_to(b,u,w)}
                else {
                    thickness:=f32(1.3) if style==5 else f32(5) if style==6 else f32(8)
                    stroke:=max(1,thickness*weight)
                    if max(x,u)>=-stroke && min(x,u)<=2*cx+stroke && max(y,w)>=-stroke && min(y,w)<=2*cy+stroke {
                        v.segment(b,x,y,u,w,stroke,inks[style])
                    }
                }
                x,y=u,w
            }
            if area {v.close_path(b)}
        }
        if area {
            id:=v.shape_end(b)
            if id!=max(u32) && !(style==4 && hide_buildings) {v.instance(b,0,id,0,0,1,0,0,1,inks[style])}
        }
    }
    // Collision bounds use actual font advances. Keep labels away from
    // controls, scale, centre sight and previously placed higher ranks.
    if hide_names {return}
    boxes: [256][4]f32
    boxes[0]={0,0,68,110}
    boxes[1]={0,cy*2-54,138,cy*2}
    boxes[2]={cx-14,cy-14,cx+14,cy+14}
    boxes[3]={2*cx-226,14,2*cx-14,60}
    used:=4
    for i in 0..=1 {
        for j in 0..=1 {
            x,y:=cx+(f32(i)-0.5)*span,cy+(f32(j)-0.5)*span
            boxes[used]={x-10,y-10,x+10,y+10}
            used+=1
        }
    }
    for _ in 0..<labels {
        rank,x,y,angle:=scalar(p),ox+scalar(p)*ratio,oy+scalar(p)*ratio,scalar(p)
        name:=label(p)
        if p.bad || used==len(boxes) {return}
        size:=f32(14) if rank==0 else f32(12) if rank==1 else f32(11)
        w:=v.measure(&fonts,.UI,size,name)/2
        c,s:=math.cos(angle),math.sin(angle)
        dx,dy:=abs(c)*w+abs(s)*8,abs(s)*w+abs(c)*8
        if x-dx<6 || x+dx>2*cx-6 || y-dy<4 || y+dy>2*cy-4 {continue}
        hit:=false
        for box in boxes[:used] {
            if x+dx>=box.x && y+dy>=box.y && x-dx<=box.z && y-dy<=box.w {hit=true;break}
        }
        if hit || v.space(b)<512+5*u32(len(name)) {continue}
        boxes[used]={x-dx-6,y-dy-4,x+dx+6,y+dy+4}
        used+=1
        ink:=theme.ink_primary if rank<=1 else u32(0xfff2ce95) if rank==2 else u32(0xffb7c9de)
        for d,k in ([5][2]f32{{-1,0},{1,0},{0,-1},{0,1},{0,0}}) {
            pen:=-w
            for ch in name {
                g:=v.glyph(&fonts,.UI,ch)
                if g.shape!=max(u32) {
                    v.instance(b,1,g.shape,x+d.x+pen*c-4*s,y+d.y+pen*s+4*c,
                        size*c,-size*s,size*s,size*c,ink if k==4 else 0xff24201e)
                }
                pen+=g.advance*size
            }
        }
    }
}
