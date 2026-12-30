package canvas

// Layout is local to the viewer. Preserve socket indices (they identify
// devices in the host) and use the caller's scratch space for ordering.
Bezel :: struct {
    box: [4]f32,
    order: int,
}

bezel :: proc(sockets:[]Socket, layout:[]Bezel, width,height,title:f32) -> (area:[4]f32) {
    area={0,0,width,height}
    if len(sockets)==0 || len(layout)<len(sockets) {return}
    side :: proc(s:Socket)->int {
        if abs(s.x)>=abs(s.y) {return 0 if s.x<0 else 1}
        return 2 if s.y<0 else 3
    }
    count:[4]int
    for s in sockets {count[side(s)]+=1}
    margin:=min(10,min(width,height)*0.05)
    extent:=[2]f32{width,height}-2*margin
    size:=min(width*0.15,height*0.33)
    columns:=max(count[2],count[3])+int(count[0]>0)+int(count[1]>0)
    gap:=min(margin,extent.x/(2*f32(columns)))
    size=min(size,(extent.x+gap)/f32(columns)-gap)
    rows:=max(count[0],count[1],1)
    spacing:=min(margin,extent.y/(2*f32(rows)))
    h:=min(size*0.5625+title,(extent.y+spacing)/f32(rows)-spacing)
    // Keep a central authoring area even with devices on opposite edges.
    h=min(h,extent.y*0.33)
    if count[0]>0 {area.x=margin+size}
    if count[1]>0 {area.z-=margin+size}
    if count[2]>0 {area.y=margin+h}
    if count[3]>0 {area.w-=margin+h}
    area.z-=area.x
    area.w-=area.y
    for n,edge in count {
        if n==0 {continue}
        vertical:=edge<2
        axis:=1 if vertical else 0
        lo,hi:=margin,margin+extent[axis]-(h if vertical else size)
        if !vertical {
            if count[0]>0 {lo+=size+gap}
            if count[1]>0 {hi-=size+gap}
        }
        step:=h+spacing if vertical else size+gap
        used:=0
        for s,i in sockets {
            if side(s)!=edge {continue}
            x:=margin if edge==0 else margin+extent.x-size
            y:=margin if edge==2 else margin+extent.y-h
            layout[i].box={x,y,size,h}
            position:=f32(s.y) if vertical else f32(s.x)
            desired:=lo+(hi-lo)*(1+position)*0.5
            layout[i].box[axis]=desired
            k:=used
            for k>0 && layout[layout[k-1].order].box[axis]>desired {
                layout[k].order=layout[k-1].order
                k-=1
            }
            layout[k].order=i
            used+=1
        }
        // Leave room for every following jack even at a shared corner.
        for entry,k in layout[:n] {
            b:=&layout[entry.order].box
            b[axis]=max(lo,min(b[axis],hi-f32(n-k-1)*step))
            lo=b[axis]+step
        }
    }
    return
}
