package stitch

import fe "computer:posix"
import kv "computer:kv3"
import v "computer:vector"

HIT_TYPE :: HIT_ROUTING+1
Typography :: struct {
    values: [3]int,
    italic: bool,
}
DEFAULT_TYPE :: Typography{values={400,14,400}}
typography: struct {
    selected, current: Typography,
    open, failed: bool,
    dragging: u32,
    work: []u64,
}
type_min := [3]int{100,14,100}
type_max := [3]int{900,32,700}

// The master data and builder are needed only during a change. The resulting
// sheets own the same four slots as the normal mounted faces.
refresh_type :: proc(h:fe.Host) {
    p:=&typography
    if p.selected==p.current {return}
    dirty=true
    p.failed=!build_type(h)
    if p.failed {
        v.load_fonts(&fonts,h,active_theme(),font_blob[:])
        p.selected=DEFAULT_TYPE
    }
    p.current=p.selected
}

build_type :: proc(h:fe.Host)->bool {
    p:=&typography
    if p.selected==DEFAULT_TYPE {return v.load_fonts(&fonts,h,active_theme(),font_blob[:])}
    if !extend(&p.work,4194304/8) {return false}
    next:=fonts
    paths:=[2]cstring{"/lib/axis/italic" if p.selected.italic else "/lib/axis/inter","/lib/axis/mono"}
    for path,i in paths {
        if p.current!=DEFAULT_TYPE {
            if i==0 && p.selected.italic==p.current.italic && p.selected.values.xy==p.current.values.xy {continue}
            if i==1 && p.selected.values.z==p.current.values.z {continue}
        }
        data,err:=fe.read_file(h,path,layer_out[:])
        if err!=.None {return false}
        for j in 0..<2 {
            slot:=2*i+j
            size:=len(font_blob)/len(fonts.faces)
            dst:=font_blob[slot*size:][:size]
            sheet:=v.variable_face(data,p.selected.values[2*i]+j*200,p.selected.values.y,p.work,dst)
            if !v.add_face(&next,v.Face(slot),sheet) {return false}
        }
    }
    fonts=next
    return true
}

type_left :: proc()->f32 {return max(4,f32(vp_w)-342)}

type_drag :: proc(x:f32) {
    i:=typography.dragging-1
    fraction:=clamp((x-type_left()-18)/296,0,1)
    typography.selected.values[i]=type_min[i]+int(fraction*f32(type_max[i]-type_min[i])+0.5)
    dirty=true
}

type_down :: proc(hit:^Hit)->bool {
    p:=&typography
    if hit==nil || hit.kind!=HIT_TYPE {
        if !p.open {return false}
        p.open,dirty=false,true
        return true
    }
    dirty=true
    switch hit.a {
    case 0:
        output_panel.open=false
        p.open=!p.open
    case 1,2,3: p.dragging=hit.a;type_drag(mouse_x)
    case 4: p.selected.italic=!p.selected.italic
    case 5: p.selected=DEFAULT_TYPE;p.failed=false
    }
    return true
}

draw_type :: proc(b:v.Canvas,t:^v.Theme) {
    p:=&typography
    if !p.open {return}
    x,y:=type_left(),topbar_h()+5
    v.rect(b,x+3,y+4,332,294,t.scrim)
    v.rect(b,x,y,332,294,t.bg_surface)
    v.border(b,x,y,332,294,1,t.border_subtle)
    push_hit(HIT_TYPE,x,y,x+332,y+294,6)
    text_run(b,.Bold,14,x+16,y+26,"Stitch type",t.ink_primary)
    button(b,x+180,y+9,64,23,p.selected.italic ? t.bg_control_active : t.bg_control,t.border_subtle,
        p.selected.italic ? t.ink_on_accent : t.ink_primary,.UI,"Italic",12,HIT_TYPE,4)
    button(b,x+250,y+9,64,23,t.bg_control,t.border_subtle,t.ink_primary,.UI,"Reset",12,HIT_TYPE,5)
    text_run(b,.UI,26,x+16,y+70,"Workshop  Aa  09",t.ink_primary)
    text_run(b,.Mono,13,x+16,y+96,"Font unavailable" if p.failed else "Plex Mono   0O / Il1 / {} []",t.ink_secondary)
    for label,i in ([3]string{"Inter weight","Optical size","Mono weight"}) {
        value:=p.selected.values[i]
        pos:=f32(value-type_min[i])/f32(type_max[i]-type_min[i])
        yy:=y+124+f32(i)*59
        text_run(b,.UI,13,x+16,yy,label,t.ink_secondary)
        raw:[12]byte
        s:=kv.buffer(raw[:])
        kv.integer(&s,u32(value))
        text_run(b,.Mono,12,x+286,yy,kv.written(&s),t.ink_primary)
        v.rect(b,x+18,yy+19,296,3,t.border_subtle)
        v.rect(b,x+18,yy+19,296*pos,3,t.bg_control_active)
        v.rect(b,x+14+296*pos,yy+13,8,15,t.ink_primary)
        push_hit(HIT_TYPE,x+10,yy+6,x+322,yy+34,u32(i+1))
    }
}
