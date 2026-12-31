// Preserve comments, spelling, ordering and unknown fields outside the
// edited spans. A splice is always assembled in the other text bank.
package simulation

import "engine:mapedit"
import layout "engine:layout"

import fe "computer:posix"

modify_field :: proc(id:u32,path,value:string,plain:bool) -> bool {
    if busy() { return false }
    x:f32
    change:=mapedit.modify_field(&doc.text,id,path,value,plain,parse_number(value,&x))
    if !stage(change) { return false }
    doc.selected=id
    return true
}

set_field :: proc(key,value:string) -> bool {
    return !busy() && stage(mapedit.set_field(&doc.text,key,value))
}

remove_item :: proc(id:u32) -> bool {
    return !busy() && stage(mapedit.remove_item(&doc.text,id))
}

// FBO1 requests are transient. Only the subsequent compiled map enters history.
shape_request :: proc(op: u32, a, b: Vec) -> bool {
    if busy() || mapedit.find(doc.index,doc.selected) == nil || len(doc.draft)-len(source()) < 28 {
        notice("Select a solid first.")
        return false
    }
    copy(doc.draft, "FBO1")
    p := raw_data(doc.draft)
    put_word(p, 4, op)
    put_word(p, 8, doc.selected)
    plane := [4]f32{a.x, a.z, b.x, b.z}
    for x, i in plane { put_word(p, 12+4*u32(i), transmute(u32)x) }
    copy(doc.draft[28:], source())
    doc.used, doc.cursor, doc.pending = doc.size+28, 0, .Shape
    return true
}

apply_shape :: proc(h: fe.Host) -> bool {
    reply, err := fe.read_file(h, "mnt/preview", scratch())
    if err != .None || len(reply) < 8 { return false }
    return stage(mapedit.shape(&doc.text,reply))
}

// A generator may expose finish alternatives beside its editable parameters.
// Use the ordinary document transaction so undo and save see the same change.
finish_label: Label
finish_ticks: int

Finish_Picker :: layout.Finish_Picker
picker: Finish_Picker
finish_names := [?]string{"wall","floor","ceiling","mat"}

finish_key :: proc(key:u32, press:bool) -> bool {
    if picker.id!=0 {
        if key==41 { picker={} ; return true }
        if key!=20 { return false }
        if !press { finish_apply() }
        return true
    }
    if key==41 && brush_tool.mode!=0 { coat_cancel(true); return true }
    if key!=20 || !press || !in_document() || len(doc.index.brushes)==0 || busy() { return false }
    if brush_tool.mode!=0 {
        if brush_tool.button==0 {
            picker={id=brush_tool.id,brush=true,opened=view_clock,count=len(brush_dials),hover=-1}
            studio.refresh=true
        }
        return true
    }
    w:=frame_world()
    hit:Hit
    found:=trace(&w.scene,player_eye(),player_gaze()*100,&hit)
    if pick_fixture(length(hit.p-player_eye())+0.02 if found else 100) { return true }
    if !found { return false }
    for &obj in doc.index.brushes {
        if len(obj.finishes)==0 || obj.id==0 { continue }
        if obj.kind=="convex" {
            distance:=length(hit.p-player_eye())
            d,_,valid:=prism_hit(obj.points,player_eye(),player_gaze(),distance+1)
            if valid && abs(distance-d)<0.005 { return open_palette(&obj,3,obj.material) }
            continue
        }
        if obj.kind=="box" {
            if !obj.box { continue }
            lo,hi:=obj.lo,obj.hi
            mid:=(lo+hi)*0.5
            p:=mid+rotate_brush(hit.p-mid,obj.rot,true)
            inside:=true
            edge:=false
            for x,j in p {
                inside=inside && x>=lo[j]-0.005 && x<=hi[j]+0.005
                edge=edge || abs(x-lo[j])<0.005 || abs(x-hi[j])<0.005
            }
            if !inside || !edge { continue }
            return open_palette(&obj,3,obj.material)
        }
        params:=obj.profile
        if params==nil { continue }
        p:=hit.p-obj.pos
        x,z,h:=params.width*0.5,params.length*0.5,params.height
        epsilon :: 0.005
        if abs(p.x)>x+epsilon || abs(p.z)>z+epsilon || p.y < -epsilon || p.y>h+epsilon { continue }
        face:u32
        if abs(p.y)<epsilon { face=1 }
        else if params.barrel {
            // The deck clips the liner below its axis. Use the polygon's
            // apothem for the inner edge so grazing hits still select a band.
            dy:=p.y-(h-x)
            radius2:=p.x*p.x+dy*dy
            band:=params.band
            segments:=params.segments
            if segments<3 || band<0 || band>=x { continue }
            inner:=(x-band)*sine(HALF_PI-PI/segments)
            if abs(abs(p.z)-z)<epsilon { face=0 }
            else if radius2<(inner-epsilon)*(inner-epsilon) { continue }
            else if band>0 && radius2<(x-band*0.5)*(x-band*0.5) { face=2 }
        } else if abs(p.y-h)<epsilon { face=2 }
        else if abs(abs(p.x)-x)>epsilon && abs(abs(p.z)-z)>epsilon { continue }
        current:=params.names[face]
        if current=="" { continue }
        return open_palette(&obj,face,current)
    }
    return false
}

open_palette :: proc(obj:^mapedit.Brush,face:u32,current:string) -> bool {
    picker={id=obj.id,revision=doc.history.revision,surface=face,hover=-1,opened=view_clock}
    for c in obj.finishes {
        if c==current { picker.index=picker.count }
        picker.count+=1
    }
    picker.materials=picker.count
    if c,_,ok:=coat_hit(); ok && c.brush==picker.id { picker.count+=len(coat_tools) }
    studio.refresh=true
    return true
}

finish_selected :: proc() -> u32 {
    return (picker.index+u32(max(0,picker.hover)))%picker.count
}

finish_pointer :: proc(e:^Input_Event) -> bool {
    switch e.u[1] {
    case 0:
        picker.cursor += [2]f32{e.f[2],e.f[3]}
        x,y := picker.cursor.x,picker.cursor.y
        radius := sqrt(x*x+y*y)
        if radius>155 { picker.cursor *= 155/radius }
        hover := sector(x,y,min(PAGE_SIZE,picker.count)) if radius>=42 else i32(-1)
        if hover!=picker.hover {
            picker.hover=hover
            studio.refresh=true
        }
    case 4: picker={}; return false
    case 1: if e.u[0]&1!=0 { finish_apply() } else { picker={} }
    case 3:
        if e.f[5]!=0 {
            if picker.brush { adjust_brush(e.f[5]); return true }
            if picker.lamp.mount!=0 { adjust_lamp(e.f[5]);return true }
            step:=picker.count-1 if e.f[5]>0 else u32(1)
            picker.index=(picker.index+step)%picker.count
            studio.refresh=true
        }
    }
    return true
}

finish_at :: proc(index:u32) -> string {
    if picker.revision!=doc.history.revision { return "" }
    if index>=picker.materials && index<picker.count { return coat_tools[index-picker.materials] }
    b:=mapedit.find(doc.index,picker.id)
    if b==nil || int(index)>=len(b.finishes) { return "" }
    return b.finishes[index]
}

finish_apply :: proc() {
    defer picker={}
    if picker.brush { return }
    if picker.lamp.mount!=0 { apply_lamp();return }
    next:=finish_at(finish_selected())
    if next=="" || busy() { return }
    if index:=finish_selected(); index>=picker.materials {
        brush_tool.mode=index-picker.materials+1
        brush_tool.id=picker.id
        if brush_tool.radius==0 {
            brush_tool.radius=0.32
            brush_tool.profile={0.35,1,1}
        }
        return
    }
    name:=finish_names[picker.surface]
    obj:=mapedit.find(doc.index,picker.id)
    if obj==nil { return }
    path:Label
    if name!="mat" {
        if obj.profile==nil || next==obj.profile.names[picker.surface] { return }
        put(&path,"params.")
    } else if next==obj.material { return }
    put(&path,name)
    if modify_field(picker.id,text(&path),next,true) {
        finish_label={}
        put(&finish_label,name)
        put(&finish_label,"   ")
        put(&finish_label,next)
        finish_ticks=240
        console_log(text(&finish_label))
    }
}
