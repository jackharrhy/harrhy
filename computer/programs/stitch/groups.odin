package stitch

import "computer:pins"
import v "computer:vector"

HIT_PORTS :: 67
HIT_PLATE :: 65
HIT_TEMPLATE :: 48
HIT_OPEN :: 49
HIT_BACK :: 50
HIT_PREVIEW :: 51
HIT_CHANNEL :: 52
HIT_INSPECT_VALUE :: 53
HIT_MORE :: 54
HIT_MAKE_GROUP :: 55
HIT_UNGROUP :: 56
HIT_PICK_LINK :: 57
HIT_MARK :: 58

Folder :: struct {
    path:string,
    x,y,h:f32,
    first,last,controls,ports,output,inlets:int,
}
expanded:string
// Incoming pins are keyed by the real destination and socket, outputs by source.
port_rows:[][4]int
folders:[]Folder
membership:[]int
folder_count:int
wire_start:int

// A node keeps its real links while collapsed. The path is editor metadata.
layout_groups :: proc() {
    folder_count=0
    if !extend(&port_rows,len(doc.nodes)) || !extend(&folders,len(doc.nodes)) || !extend(&membership,len(doc.nodes)) { return }
    for f,i in doc.nodes[:doc.n] {
        port_rows[i]={}
        membership[i]=-1
        if i<=1 || f.path==doc.folder { continue }
        if !below(f.path,doc.folder) { membership[i]=-2; continue }
        path:=child_path(f.path,doc.folder)
        k:=0
        for k<folder_count && folders[k].path!=path { k+=1 }
        if k==folder_count {
            folders[k]=Folder{path=path,first=i}
            folder_count+=1
        }
        g:=&folders[k]
        membership[i]=k
        g.last=i
        if f.label!="" {
            if f.row[0]==u32(pins.Op.Colour) { g.controls+=4 }
            if f.row[0]==u32(pins.Op.Number) || f.row[0]==u32(pins.Op.Value) { g.controls+=1 }
        }
    }
    for i in 1..<doc.n {
        to:=membership[i]
        for src,j in doc.nodes[i].row[1:4] {
            if src==0 { continue }
            from:=membership[src]
            if from==to { continue }
            if from>=0 {
                g:=&folders[from]
                if g.output==0 { g.output=int(src) }
                if g.path==expanded && port_rows[src][3]==0 {
                    g.ports+=1
                    port_rows[src][3]=g.ports
                }
            }
            if to>=0 && folders[to].path==expanded {
                folders[to].ports+=1
                port_rows[i][j]=folders[to].ports
            }
        }
    }
    // Compact groups tie all wires from one upstream group together.
    // Reserve one landing per bundle, separate from the named pin rows.
    for &g,k in folders[:folder_count] {
        if g.path==expanded { continue }
        for &flag in doc.marks[:folder_count] { flag=false }
        for dest in g.first..=g.last {
            if membership[dest]!=k { continue }
            for src,j in doc.nodes[dest].row[1:4] {
                if src==0 { continue }
                from:=membership[src]
                if from==k || from == -2 { continue }
                if from>=0 && folders[from].path!=expanded {
                    if doc.marks[from] { continue }
                    doc.marks[from]=true
                }
                g.inlets+=1
                port_rows[dest][j]=-g.inlets
            }
        }
    }
    // Sort visible groups by upstream depth. Do not expand hidden operators.
    for &g in folders[:folder_count] { g.x=0 }
    for pass in 0..<3 {
        for &f,i in doc.nodes[2:doc.n] {
            dst:=membership[i+2]
            if dst<0 { continue }
            for src in f.row[1:4] {
                if src==0 { continue }
                k:=membership[src]
                if k>=0 && dst!=k { folders[dst].x=max(folders[dst].x,min(2,folders[k].x+1)) }
            }
        }
    }
    heights:=[3]f32{65,65,65}
    for &g in folders[:folder_count] {
        col:=int(g.x)
        if g.output==0 { g.output=g.last }
        g.h=61+24*f32(g.controls+g.ports)
        g.y=heights[col]
        heights[col]+=g.h+22
        g.x=15+231*f32(col)
    }
}

group_selection :: proc() {
    selected:=0
    for f in doc.nodes[2:doc.n] { if f.marked && in_group(f.path,doc.folder) { selected+=1 } }
    if selected==0 { show_pick("","Select the nodes to group."); return }
    remember()
    path:=fresh_name(join_path(doc.folder,"Group"))
    if path=="" { return }
    for &f in doc.nodes[2:doc.n] {
        if !f.marked || !in_group(f.path,doc.folder) { continue }
        if f.path==doc.folder { f.path=path }
        else { f.path=join_path(path,f.path[len(doc.folder)+int(doc.folder!=""):]) }
        f.marked=false
        if f.label=="" && (f.row[0]==u32(pins.Op.Number) || f.row[0]==u32(pins.Op.Colour) || f.row[0]==u32(pins.Op.Value)) { f.label="Value" }
    }
    revise()
}

ungroup :: proc() {
    if doc.folder=="" { return }
    remember()
    parent:=parent_path(doc.folder)
    for &f in doc.nodes[2:doc.n] {
        if f.path==doc.folder { f.path=parent }
        else if below(f.path,doc.folder) { f.path=join_path(parent,f.path[len(doc.folder)+1:]) }
    }
    doc.folder=parent
    revise()
}

group_pos :: proc(k:int) -> (f32,f32) {
    g:=folders[k]
    return (project.origin+g.x-cam_x)*cam_zoom,topbar_h()+(g.y-cam_y)*cam_zoom
}

port_y :: proc(g:Folder,y:f32,row:int) -> f32 {
    return y+(46+24*f32(g.controls+row-1))*cam_zoom
}

outlet :: proc(i:int) -> (f32,f32) {
    if k:=membership[i]; k>=0 {
        x,y:=group_pos(k)
        row:=port_rows[i][3]
        return x+191*cam_zoom,port_y(folders[k],y,row) if row!=0 else y+16*cam_zoom
    }
    x,y:=field_pos(i)
    return x+CARD_WIDTH*cam_zoom,y+14*cam_zoom
}

draw_graph_wires :: proc(b:v.Canvas,t:^v.Theme,disc:u32) {
    z:=cam_zoom
    for i in 1..<doc.n {
        to:=membership[i]
        if to == -2 { continue }
        if to>=0 && i!=folders[to].first { continue }
        end:=i if to<0 else folders[to].last
        for dest in i..=end {
            if membership[dest]!=to { continue }
            for edge:=diagram.nodes[field_nodes[dest]].first;edge>=0;edge=diagram.edges[edge].next {
                link:=diagram.edges[edge]
                src,j:=field_rows[link.source.node],link.sink.socket
                from:=membership[src]
                if from == -2 || from>=0 && from==to { continue }
                if to>=0 && port_rows[dest][j]==0 { continue }
                x,y:=outlet(int(src))
                tx,ty:=input_pos(dest,j)
                if to>=0 {
                    tx,ty=group_pos(to)
                    row:=port_rows[dest][j]
                    if row>0 { ty=port_y(folders[to],ty,row) }
                    else { ty+=z*(6+(folders[to].h-12)*f32(-row)/f32(folders[to].inlets+1)) }
                }
                ink:=field_ink[pins.ops[pins.Op(doc.nodes[src].row[0])].output]
                trace:=is_hov(HIT_FIELD_IN,u32(dest),u32(j)) || is_hov(HIT_FIELD_OUT,u32(src)) ||
                       is_hov(HIT_PREVIEW,u32(src)) || doc.inspect==src
                if trace { ink=t.ink_primary }
                else if hover_kind==HIT_FIELD_IN || hover_kind==HIT_FIELD_OUT { ink=t.border_idle }
                weight:=f32(3.2) if trace else f32(1.8)
                if from>=0 && to>=0 && folders[from].x==folders[to].x {
                    // Turn back in the gap between cards, never through a card.
                    _,top:=group_pos(to)
                    lane:=top-11*z if y<ty else top+(folders[to].h+11)*z
                    cable(b,{x,y},{x+14*z,lane},ink,weight)
                    v.segment(b,x+14*z,lane,tx-14*z,lane,weight,ink)
                    cable(b,{tx-14*z,lane},{tx,ty},ink,weight)
                } else if from>=0 && to>=0 && folders[to].x-folders[from].x>232 {
                    // Bundle long links below the intervening column.
                    track:=max(y,ty)
                    for middle,k in folders[:folder_count] {
                        if middle.x<=folders[from].x || middle.x>=folders[to].x { continue }
                        _,my:=group_pos(k)
                        track=max(track,my+(middle.h+14)*z)
                    }
                    cable(b,{x,y},{x+32*z,track},ink,weight)
                    v.segment(b,x+32*z,track,tx-32*z,track,weight,ink)
                    cable(b,{tx-32*z,track},{tx,ty},ink,weight)
                } else {
                    draw_wire(b,t,disc,x,y,tx,ty,"",max(u32),ink,weight)
                }
                if to>=0 && folders[to].path!=expanded {
                    socket(b,disc,tx,ty,5*z,2*z,ink,t.bg_desk)
                    push_hit(HIT_PORTS,tx-7,ty-7,tx+7,ty+7,u32(folders[to].first))
                }
            }
        }
    }
}

slider :: proc(b:v.Canvas,t:^v.Theme,x,y,w:f32,ink:u32,label:string,i,j:int,amount:f32,kind:u32) {
    z:=cam_zoom
    lo,span:=x+78*z,w-92*z
    text_clip(b,.UI,12*z,x+11*z,y+4*z,63*z,label,t.ink_secondary)
    v.rect(b,lo,y-2*z,span,4*z,t.border_subtle)
    v.rect(b,lo,y-2*z,span*amount,4*z,ink)
    v.rect(b,lo+span*amount-2*z,y-6*z,4*z,12*z,ink)
    push_hit(kind,lo,y-10*z,lo+span,y+10*z,u32(i),u32(j))
}

numeric_range :: proc(f:Field) -> (f32,f32) {
    if f.high>f.low { return f.low,f.high }
    n:=max(1,abs(transmute(f32)f.row[4])*2)
    return -n,n
}

port_label :: proc(i:int) -> string {
    f:=doc.nodes[i]
    if f.label!="" { return f.label }
    if f.path!="" { return leaf(f.path) }
    return pins.ops[pins.Op(f.row[0])].name
}

draw_groups :: proc(b:v.Canvas,t:^v.Theme,disc:u32) {
    z:=cam_zoom
    w:=191*z
    for g,k in folders[:folder_count] {
        x,y:=group_pos(k)
        a:=u32(g.first)
        ink:=field_ink[pins.ops[pins.Op(doc.nodes[g.output].row[0])].output]
        v.rect(b,x,y,w,g.h*z,t.bg_surface)
        v.rect(b,x,y,w,32*z,hover_bg(t,HIT_OPEN,a,t.bg_control))
        v.rect(b,x,y,4*z,32*z,ink)
        v.border(b,x,y,w,g.h*z,1,t.border_subtle)
        text_clip(b,.Bold,13*z,x+12*z,y+21*z,w-86*z,leaf(g.path),t.ink_primary)
        text_run(b,.Bold,16*z,x+w-23*z,y+21*z,">",ink)
        push_hit(HIT_OPEN,x,y,x+w,y+32*z,a)
        button(b,x+w-73*z,y+5*z,43*z,22*z,t.bg_surface,0,ink,.UI,
               "Hide" if g.path==expanded else "Pins",11*z,HIT_PORTS,a)
        if port_rows[g.output][3]==0 {
            socket(b,disc,x+w,y+16*z,5,2,ink,t.bg_desk)
            push_hit(HIT_FIELD_OUT,x+w-9*z,y+5*z,x+w+9*z,y+26*z,u32(g.output))
        }
        yy:=y+46*z
        for i in g.first..=g.last {
            f:=doc.nodes[i]
            if membership[i]!=k || f.label=="" { continue }
            if f.row[0]==u32(pins.Op.Colour) {
                text_clip(b,.Bold,12*z,x+11*z,yy+4*z,111*z,f.label,t.ink_primary)
                v.rect(b,x+133*z,yy-6*z,44*z,12*z,f.row[4])
                yy+=24*z
                for label,c in ([3]string{"Red","Green","Blue"}) {
                    slider(b,t,x,yy,w,field_ink[.Colour],label,i,c,f32(f.row[4]>>u32(8*c)&255)/255,HIT_SLIDER)
                    yy+=24*z
                }
            } else if f.row[0]==u32(pins.Op.Value) {
                slider(b,t,x,yy,w,field_ink[.Value],f.label,i,0,f32(f.row[4]&255)/255,HIT_SLIDER)
                yy+=24*z
            } else if f.row[0]==u32(pins.Op.Number) {
                lo,hi:=numeric_range(f)
                slider(b,t,x,yy,w,field_ink[.Value],f.label,i,0,clamp((transmute(f32)f.row[4]-lo)/(hi-lo),0,1),HIT_SLIDER)
                yy+=24*z
            }
        }
        if g.ports>0 {
            for i in g.first..=g.last {
                if membership[i]!=k { continue }
                info:=pins.ops[pins.Op(doc.nodes[i].row[0])]
                title:=port_label(i)
                for row,j in port_rows[i] {
                    if row==0 { continue }
                    py:=port_y(g,y,row)
                    if j==3 {
                        col:=field_ink[info.output]
                        text_clip(b,.UI,12*z,x+12*z,py+4*z,101*z,title,col)
                        button(b,x+121*z,py-10*z,58*z,20*z,t.bg_control,0,col,.UI,
                               "Inspect" if doc.inspect!=i else "Finish",11*z,HIT_PREVIEW,u32(i))
                        socket(b,disc,x+w,py,5,2,col,t.bg_desk)
                        push_hit(HIT_FIELD_OUT,x+w-10*z,py-10*z,x+w+10*z,py+10*z,u32(i))
                    } else {
                        pin:=info.inputs[j]
                        col:=field_ink[pin.kind]
                        if cap_kind==CAP_LINK && !compatible(drag.i,i,j) { col=t.ink_muted }
                        src:=int(doc.nodes[i].row[j+1])
                        text_clip(b,.UI,12*z,x+11*z,py+4*z,83*z,port_label(src),col)
                        push_hit(HIT_PREVIEW,x+11*z,py-10*z,x+91*z,py+10*z,u32(src))
                        text_clip(b,.UI,12*z,x+95*z,py+4*z,91*z,title if doc.nodes[i].path!=g.path else pin.name,t.ink_secondary)
                        socket(b,disc,x,py,5,2,col,col)
                        push_hit(HIT_FIELD_IN,x-10*z,py-10*z,x+10*z,py+10*z,u32(i),u32(j))
                    }
                }
            }
            yy+=24*f32(g.ports)*z
        }
        button(b,x+6*z,yy-11*z,w-75*z,21*z,hover_bg(t,HIT_PREVIEW,u32(g.output)),0,t.ink_secondary,.UI,
               "Inspect" if doc.inspect!=g.output else "Return to finish",11*z,HIT_PREVIEW,u32(g.output))
        button(b,x+w-66*z,yy-11*z,60*z,21*z,t.bg_control,0,ink,.UI,
               "Marked" if doc.nodes[g.first].marked else "Select",11*z,HIT_SELECT_GROUP,a)
    }
}

draw_inspector :: proc(b:v.Canvas,t:^v.Theme,x,y,w:f32) {
    z:=cam_zoom
    v.rect(b,x,y,w,89*z,t.bg_surface)
    names:=[5]string{"Lit","RGB","Rough","Metal","XYZ"}
    for name,i in names {
        width:=w/5
        on:=(doc.controls&255)==u32(i)
        button(b,x+width*f32(i),y,width,24*z,t.bg_control if on else hover_bg(t,HIT_CHANNEL,u32(i)),0,
               t.ink_primary if on else t.ink_secondary,.Bold,name,11*z,HIT_CHANNEL,u32(i))
    }
    for label,j in ([2]string{"Light","Zoom"}) {
        amount:=f32(doc.controls>>u32(8+8*j)&255)/255
        slider(b,t,x,y+(41+23*f32(j))*z,w,field_ink[.Value],label,0,1+j,amount,HIT_INSPECT_VALUE)
    }
    for name,i in ([3]string{"Mesh","Slot","Narrow"}) {
        on:=doc.controls&(u32(1)<<u32(24+i))!=0
        button(b,x+w*f32(i)/3,y+89*z,w/3,24*z,t.bg_control if on else t.bg_surface,0,
               SURFACE_COLOUR if on else t.ink_secondary,.Bold,name,11*z,HIT_PLATE,u32(i))
    }
    if doc.inspect!=0 {
        button(b,x,y+114*z,w,25*z,t.bg_control,0,t.ink_primary,.Bold,"Back to finish",12*z,HIT_PREVIEW,0)
        if doc.inspect<doc.n {
            op:=pins.Op(doc.nodes[doc.inspect].row[0])
            v.rect(b,x,y+140*z,w,48*z,t.bg_surface)
            text_clip(b,.Bold,12*z,x+10*z,y+157*z,w-20*z,pins.ops[op].name,field_ink[pins.ops[op].output])
            text_clip(b,.UI,12*z,x+10*z,y+176*z,w-20*z,op_help[op],t.ink_secondary)
        }
    }
}
