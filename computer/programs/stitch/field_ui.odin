package stitch

import "computer:pins"
import v "computer:vector"

HIT_ADD_FIELD :: 41
HIT_DEL_FIELD :: 42
HIT_FIELD_TITLE :: 43
HIT_FIELD_OUT :: 44
HIT_FIELD_IN :: 45
HIT_SLIDER :: 46
HIT_HISTORY :: 47
HIT_APPLY :: 59
HIT_OUTPUT :: 60
HIT_SCOPE :: 66
CAP_FIELD :: 10
CAP_SLIDER :: 11
CAP_LINK :: 12
CARD_WIDTH :: 178
SURFACE_COLOUR :: 0xff8bd992
field_ink := [pins.Field_Type]u32{.None=0,.Pair=0xffff97c1,.Colour=0xffffcd66,.Vector=0xffac98ff,.Value=0xff79c6ec,.Surface=SURFACE_COLOUR}

drag:struct { i,j:int, dx,dy:f32 }

add_field :: proc(op:pins.Op) {
    if !reserve_fields(doc.n+1) { full_notice(); return }
    remember()
    info:=pins.ops[op]
    f:=Field{row={u32(op),0,0,0,info.initial}}
    f.path=doc.folder
    if op==.Number { f.low,f.high=-1,1 }
    for slot:=0;;slot+=1 {
        f.x=18+226*f32(slot/3)
        f.y=64+178*f32(slot%3)
        if slot>=9 { f.x=18+226*f32(slot%3); f.y=64+178*f32(slot/3) }
        vacant:=true
        for other in doc.nodes[2:doc.n] {
            if other.path==doc.folder && abs(other.x-f.x)<200 && abs(other.y-f.y)<170 { vacant=false; break }
        }
        if vacant { break }
    }
    doc.nodes[doc.n]=f
    doc.selected=doc.n
    doc.n+=1
    revise()
}

field_pos :: proc(i:int) -> (x,y:f32) {
    if i==1 {
        w:=&wins[preview_port()]
        return w.card_x,w.card_y
    }
    f:=doc.nodes[i]
    p:=display_node(f.id,PLACE,{f.x,f.y})
    return node_position({project.origin+p.x,p.y})
}

input_pos :: proc(i,j:int) -> (f32,f32) {
    x,y:=field_pos(i)
    if i==1 { x-=14*cam_zoom }
    return x,y+(43+24*f32(j))*cam_zoom
}

field_move :: proc(x,y:f32) -> bool {
    if cap_kind!=CAP_SLIDER { return false }
    if !editing() || drag.i>=doc.n { cap_kind=CAP_NONE; return true }
    f:=&doc.nodes[drag.i]
    {
        shift:=u32(drag.j*8)
        n:=u32(clamp((x-drag.dx)/drag.dy,0,1)*255+0.5)
        target:=&f.row[4]
        if drag.i==0 { target=&doc.controls }
        value:=(target^&~(u32(255)<<shift))|(n<<shift)
        if drag.i!=0 && f.row[0]==u32(pins.Op.Number) {
            if f.high<=f.low { f.low,f.high=numeric_range(f^) }
            lo,hi:=f.low,f.high
            value=transmute(u32)(lo+(hi-lo)*clamp((x-drag.dx)/drag.dy,0,1))
        }
        if value!=target^ {
            if drag.i==0 { target^=value } else { set_control(f,value) }
            revise()
        }
    }
    dirty=true
    return true
}

field_down :: proc(h:^Hit,x,y:f32) -> bool {
    if !editing() { return false }
    i,j:=int(h.a),int(h.b)
    if h.kind!=HIT_MORE { field_menu=0 }
    switch h.kind {
    case HIT_INSTANCE: instance_group()
    case HIT_UNIQUE: make_unique()
    case HIT_SELECT_GROUP: mark_group(i)
    case HIT_NAME: naming={active=true,index=i}
    case HIT_SCOPE:
        if doc.apply_n==0 && doc.single_face!=(i==1) {
            doc.single_face=!doc.single_face
            doc.bound={}
        }
    case HIT_APPLY: apply_graph()
    case HIT_OUTPUT:
        if doc.nodes[1].row[0]==u32(pins.Op.Surface) && reserve_fields(doc.n+1) {
            remember()
            doc.nodes[doc.n]=doc.nodes[1]
            doc.nodes[doc.n].id=0
            doc.nodes[doc.n].x,doc.nodes[doc.n].y=484,550
            doc.nodes[1]=Field{row={u32(pins.Op.Output),u32(doc.n),0,0,0}}
            doc.n+=1
            revise()
        }
    case HIT_TEMPLATE: load_template(i); wire_start=0
    case HIT_MORE: field_menu=0 if field_menu==h.a else h.a
    case HIT_PORTS:
        path:=child_path(doc.nodes[i].path,doc.folder)
        expanded="" if expanded==path else path
    case HIT_OPEN:
        doc.folder=child_path(doc.nodes[i].path,doc.folder)
        doc.selected=0
    case HIT_BACK: doc.folder=parent_path(doc.folder)
    case HIT_PREVIEW:
        doc.inspect=0 if doc.inspect==i else i
        doc.controls&=~u32(255)
        if doc.inspect!=0 { doc.controls|=1 }
        revise()
    case HIT_PLATE:
        doc.controls~=u32(1)<<u32(24+i)
        revise()
    case HIT_CHANNEL:
        doc.controls=(doc.controls&~u32(255))|h.a
        revise()
    case HIT_PICK_LINK: wire_start=0 if wire_start==i else i
    case HIT_MAKE_GROUP: group_selection()
    case HIT_UNGROUP: ungroup()
    case HIT_MARK: doc.nodes[i].marked=!doc.nodes[i].marked
    case HIT_ADD_FIELD: add_field(pins.Op(i))
    case HIT_DEL_FIELD: remove_field(i)
    case HIT_HISTORY: recall(i==1)
    case HIT_FIELD_IN:
        if wire_start!=0 {
            connect_field(wire_start,i,j)
            wire_start=0
        } else if doc.nodes[i].row[1+j]!=0 {
            remember()
            link_members(0,i,j)
            revise()
        }
    case HIT_SLIDER,HIT_INSPECT_VALUE:
        drag.i,drag.j=i,j
        doc.selected=i
        if i!=0 && shared.board==0 { remember() }
        cap_kind=CAP_SLIDER
        drag.dx,drag.dy=h.x0,h.x1-h.x0
        field_move(x,y)
    case: return false
    }
    dirty=true
    return true
}

field_menu:u32
menu_names := [?]string{"Materials","Inputs","Math","Layers","Edit"}
op_help := [pins.Op]string{
    .Invalid="",
    .Colour="Constant RGB pigment",.Value="Scalar between zero and one",.Number="Scalar with an editable range",
    .Position="3D point in world space",.UV="Projected surface coordinates",.Footprint="Width of one pixel in world space",
    .Noise="Layered 3D noise with a seed",.Ramp="Threshold with adjustable softness",
    .Add="Sum two values",.Subtract="Subtract B from A",.Multiply="Scale A by B",.Clamp="Limit a value to zero through one",
    .Mix="Blend colours using a mask",.Warp="Offset a position using a field",
    .Grain="Continuous noise at a 2D point",.Hash="Random value at a 2D point",
    .Scale="Scale both coordinate axes",.Stretch="Scale each axis separately",.Translate="Move the sampling origin",
    .Floor="Round down to the cell origin",.Combine="Pack two values into a pair",.X="First component of a pair",.Y="Second component of a pair",
    .Smooth="Smooth ramp between two bounds",.Lerp="Interpolate between two values",
    .Tint="Apply a gain to a colour",.Surface="Combine colour, roughness and metal",
    .Relief="Add fine slope to a surface",.Blend="Mix two complete surfaces",.Output="Expose a finished surface input",
    .Foot="Metres to a supporting joint",.Edge="Metres to a sharp outer edge",.Contact="Metres to an inside joint",
    .Across="Local width from zero to one",.Along="Local depth from zero to one",.Height="Local height from zero to one",
    .Falloff="Fade from a solid core to the radius",.Paint="Overlay manual wear and repaint",.Coverage="Amount painted by hand",
}

field_category :: proc(op:pins.Op) -> u32 {
    switch op {
    case .Colour,.Value,.Number,.Position,.UV,.Footprint,.Edge,.Contact,.Foot,.Across,.Along,.Height,.Coverage: return 2
    case .Mix,.Tint,.Surface,.Relief,.Blend,.Paint,.Falloff,.Output,.Noise,.Grain,.Hash,.Ramp: return 4
    case .Invalid,.Add,.Multiply,.Warp,.Subtract,.Floor,.Combine,.X,.Y,.Scale,.Stretch,.Translate,.Smooth,.Lerp,.Clamp: return 3
    }
    return 0
}

menu_entry :: proc(b:v.Canvas,t:^v.Theme,x,y,w,h:f32,title,help:string,ink,kind,id:u32) {
    active:=is_hov(kind,id)
    v.rect(b,x,y,w,h,t.bg_control if active else t.bg_surface)
    v.rect(b,x+5,y+6,3,h-12,ink)
    text_clip(b,.Bold,12,x+17,y+h/2+4,108,title,ink)
    text_clip(b,.UI,12,x+130,y+h/2+4,w-139,help,t.ink_primary if active else t.ink_secondary)
    push_hit(kind,x,y,x+w,y+h,id)
}

draw_field_bar :: proc(b:v.Canvas,t:^v.Theme) {
    if !editing() { field_menu=0; return }
    y:=topbar_h()+7
    width:=f32(vp_w)
    step:=min(96,max(61,(width-217)/5))
    v.rect(b,0,y-7,width,40,t.bg_desk)
    for title,i in menu_names {
        id:=u32(i+1)
        button(b,10+step*f32(i),y,step-3,26,t.bg_control if field_menu==id else hover_bg(t,HIT_MORE,id,t.bg_surface),
            t.border_subtle,t.ink_primary,.Bold,title,12,HIT_MORE,id)
    }
    if shared.board==0 {
        x:=max(10+5*step,width-212)
        if x+205>width { x=10; y+=29 }
        for title,i in ([2]string{"Brush","Face"}) {
            on:=doc.single_face==(i==1)
            button(b,x+60*f32(i),y,59,26,t.bg_control if on else t.bg_surface,t.border_subtle,
                SURFACE_COLOUR if on else t.ink_muted,.Bold,title,12,HIT_SCOPE,u32(i))
        }
        button(b,x+127,y,75,26,hover_bg(t,HIT_APPLY,0,t.bg_control),t.border_subtle,SURFACE_COLOUR if doc.bound!={} else t.ink_muted,.Bold,"Apply",12,HIT_APPLY,0)
    }
    x:=18+step*5
    if doc.folder!="" {
        button(b,12,y+31,68,23,t.bg_control,0,t.ink_primary,.Bold,"< Back",12,HIT_BACK)
        text_clip(b,.Bold,12,91,y+47,width-106,doc.folder,t.ink_secondary)
    }
    if naming.active {
        v.rect(b,14,y+29,450,30,t.bg_control)
        text_run(b,.Bold,13,24,y+48,"Name",SURFACE_COLOUR)
        text_run(b,.UI,13,82,y+48,string(naming.text[:naming.n]),t.ink_primary)
    } else if wire_start>0 { text_run(b,.Bold,12,x,y+17,"Choose a matching input",SURFACE_COLOUR) }
    else if width-x>360 {
        id:=doc.inspect
        if hover_kind==HIT_PREVIEW || hover_kind==HIT_FIELD_TITLE || hover_kind==HIT_FIELD_OUT { id=int(hover_a) }
        if id>1 && id<doc.n {
            op:=pins.Op(doc.nodes[id].row[0])
            text_clip(b,.Bold,12,x,y+17,115,pins.ops[op].name,field_ink[pins.ops[op].output])
            text_clip(b,.UI,12,x+120,y+17,width-x-340,op_help[op],t.ink_secondary)
        } else {
            text_clip(b,.UI,12,x,y+17,width-x-220,"Inspect any output to view its layer",t.ink_muted)
        }
    }
    if field_menu==0 { return }
    w:=min(386,width-12)
    x=min(10+f32(field_menu-1)*step,width-w-6)
    y=topbar_h()+36
    h:=min(32,(f32(vp_h)-y-6)/15)
    if field_menu==1 {
        for i in 0..=len(library) {
            title:="Empty" if i==0 else library[i-1].name
            menu_entry(b,t,x,y,w,h,title,"Start a blank graph" if i==0 else "Open editable groups",SURFACE_COLOUR,HIT_TEMPLATE,u32(i))
            y+=h
        }
    } else if field_menu==5 {
        for entry,i in ([?]struct{name,tip:string,kind:u32}{
            {"Undo","Undo the last change",HIT_HISTORY},{"Redo","Reapply the last change",HIT_HISTORY},
            {"Group","Collect selected nodes",HIT_MAKE_GROUP},{"Ungroup","Unpack the current group",HIT_UNGROUP},
            {"Instance","Share controls with a new copy",HIT_INSTANCE},{"Make unique","Detach shared controls",HIT_UNIQUE},
            {"Rename","Rename this group",HIT_NAME},
        }) {
            if i>=3 && doc.folder=="" { break }
            ink:=t.ink_primary
            if entry.kind==HIT_HISTORY && shared.board!=0 && !history_available(i==1) { ink=t.ink_muted }
            menu_entry(b,t,x,y,w,h,entry.name,entry.tip,ink,entry.kind,u32(i==1))
            y+=h
        }
    } else {
        for info,op in pins.ops {
            if op==.Invalid || field_category(op)!=field_menu || (op==.Output && doc.nodes[1].row[0]==u32(op)) { continue }
            menu_entry(b,t,x,y,w,h,info.name,op_help[op],field_ink[info.output],HIT_OUTPUT if op==.Output else HIT_ADD_FIELD,u32(op))
            y+=h
        }
    }
}

draw_fields :: proc(b:v.Canvas,t:^v.Theme,disc:u32) {
    if !editing() || doc.n<2 { return }
    z:=cam_zoom
    draw_graph_wires(b,t,disc)
    draw_groups(b,t,disc)
    if cap_kind==CAP_LINK {
        mx,my:=lead_tip()
        x,y:=outlet(drag.i)
        colour:=field_ink[pins.ops[pins.Op(doc.nodes[drag.i].row[0])].output]
        draw_wire(b,t,disc,x,y,mx,my,"",max(u32),colour)
    }
    for i in 1..<doc.n {
        if membership[i]!=-1 { continue }
        x,y:=field_pos(i)
        a:=u32(i)
        row:=doc.nodes[i].row
        op:=pins.Op(row[0])
        info:=pins.ops[op]
        ink:=field_ink[info.output]
        width:=f32(CARD_WIDTH)*z
        inputs,controls:=0,0
        for pin in info.inputs { if pin.kind!=.None { inputs+=1 } }
        for name in info.controls { if name!="" { controls+=1 } }
        top:=y+(34+24*f32(inputs))*z
        if op==.Number { controls=1 }
        if i==1 {
            w:=&wins[preview_port()]
            width=w.card_w
            top=y+w.card_h+8*z
            v.rect(b,x,top-4*z,width,56*z,t.bg_surface)
            draw_inspector(b,t,x,top+f32(controls)*24*z+4*z,width)
        } else {
            height:=(61+24*f32(controls+inputs))*z
            title:=doc.nodes[i].label if doc.nodes[i].label!="" else info.name
            node_card(b,t,x,y,width,height,ink,title,i==doc.selected,HIT_FIELD_TITLE,a)
            if op==.Colour { v.rect(b,x+86*z,y+6*z,41*z,16*z,row[4]) }
            button(b,x+width-56*z,y+3*z,23*z,21*z,t.bg_surface,0,ink,.UI,"Aa",11*z,HIT_NAME,a)
            button(b,x+width-32*z,y+3*z,20*z,21*z,0,0,t.ink_muted,.Bold,"x",11*z,HIT_DEL_FIELD,a)
            by:=y+height-24*z
            button(b,x+3*z,by,59*z,21*z,t.bg_control,0,ink,.UI,"Inspect" if doc.inspect!=i else "Finish",11*z,HIT_PREVIEW,a)
            button(b,x+64*z,by,51*z,21*z,t.bg_control,0,ink,.UI,"Wire" if wire_start!=i else "Cancel",11*z,HIT_PICK_LINK,a)
            button(b,x+117*z,by,58*z,21*z,t.bg_control,0,ink,.UI,"Marked" if doc.nodes[i].marked else "Select",11*z,HIT_MARK,a)
            socket(b,disc,x+width,y+14*z,6,2,ink,t.bg_desk)
            push_hit(HIT_FIELD_OUT,x+width-10,y+14*z-10,x+width+10,y+14*z+10,a)
        }
        for pin,j in info.inputs {
            if pin.kind==.None { continue }
            px,py:=input_pos(i,j)
            active:=cap_kind!=CAP_LINK || compatible(drag.i,i,j)
            col:=active ? field_ink[pin.kind] : t.border_subtle
            pos:=i==1 ? px-v.measure(&fonts,.UI,13*z,pin.name)-12*z : px+12*z
            if i==1 { v.rect(b,pos-4*z,py-10*z,px-pos,20*z,t.bg_desk) }
            text_run(b,.UI,13*z,pos,py+4*z,pin.name,t.ink_secondary)
            socket(b,disc,px,py,active && cap_kind==CAP_LINK ? 8 : 5,2,col,row[1+j]!=0 ? col : t.bg_surface)
            push_hit(HIT_FIELD_IN,px-10,py-10,px+10,py+10,a,u32(j))
        }
        if op==.Number {
            lo,hi:=numeric_range(doc.nodes[i])
            slider(b,t,x,top+10*z,width,ink,"Value",i,0,clamp((transmute(f32)row[4]-lo)/(hi-lo),0,1),HIT_SLIDER)
        }
        for label,j in info.controls {
            if label=="" { continue }
            yy:=top+f32(j*24+10)*z
            lo,span:=x+78*z,width-92*z
            amount:=f32((row[4]>>u32(j*8))&255)/255
            driven:=op==.Surface && row[2+j]!=0 || op==.Mix && row[3]!=0
            color:=driven ? t.ink_muted : ink
            text_run(b,.UI,12*z,x+11*z,yy+4*z,label,t.ink_secondary)
            v.rect(b,lo,yy-2*z,span,4*z,t.border_subtle)
            v.rect(b,lo,yy-2*z,span*amount,4*z,color)
            v.rect(b,lo+span*amount-2*z,yy-6*z,4*z,12*z,color)
            if !driven { push_hit(HIT_SLIDER,lo,yy-10*z,lo+span,yy+10*z,a,u32(j)) }
        }
    }
}
