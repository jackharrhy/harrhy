package simulation

shadow_title :: proc(msg:^Label) {
    a:=&shadow_atlas
    put(msg,"SHADOWS   ")
    number(msg,a.resident)
    put(msg,"/")
    number(msg,a.requested)
    put(msg," local   ")
    number(msg,a.promoted)
    put(msg," detailed   ")
    number(msg,a.updated)
    put(msg," refreshed   ")
    number(msg,a.pending)
    put(msg," queued")
    put(msg,"   age ")
    number(msg,a.stats.oldest)
    put(msg,"   inst ")
    number(msg,a.stats.capacity)
    put(msg,"   bytes ")
    number(msg,a.stats.oversize)
    put(msg,"   cmds ")
    number(msg,a.stats.commands)
    if shadow_freeze { put(msg,"   LOCK") }
}

paint_shadow_atlas :: proc(panel: Panel) {
    a:=&shadow_atlas
    if a.edge==0 { return }
    side:=min(192,panel.h-40)
    if side<=0 { return }
    edge:=int(max(a.extent.x,a.extent.y))
    if edge==0 { return }
    ui_fill(panel,10,32,side*int(a.extent.x)/edge,side*int(a.extent.y)/edge,0xff14100e)
    for &p in a.lamps[:a.count] {
        if p.kind==0 { continue }
        for page,i in ([3]Shadow_Page{p.base,p.detail,p.motion}) {
            if page.rect.side==0 || (!page.valid && !page.dirty) { continue }
            t:=page.rect
            x:=10+int(t.x)*side/edge
            y:=32+int(t.y)*side/edge
            size:=int(t.side)*side/edge
            cols:=3 if p.kind==2 else (2 if p.kind==3 else 1)
            rows:=2 if p.kind==2 else 1
            colours:=[3]u32{0xffb2d38a,0xff61bcf9,0xffe595cb}; colour:=colours[i]
            if p.kind==3 { colour=0xffedd484 }
            if page.updated { colour=0xfffafafa }
            if page.dirty { colour=0xff5355f1 }
            ui_fill(panel,x,y,max(1,size*cols-1),max(1,size*rows-1),colour)
        }
    }
    msg: Label
    put(&msg,"D32    ")
    number(&msg,a.extent.x)
    put(&msg," x ")
    number(&msg,a.extent.y)
    put(&msg,"    ")
    decimal(&msg,f32(a.extent.x)*f32(a.extent.y)/262144)
    put(&msg," MiB")
    label(panel,220,34,text(&msg),0xfff9fafa)
    label(panel,220,62,"Base",0xffb2d38a)
    label(panel,304,62,"Detail",0xff61bcf9)
    label(panel,398,62,"Moving",0xffe595cb)
    label(panel,490,62,"Sun",0xffedd484)
    label(panel,220,84,"Updated this frame",0xfffafafa)
    label(panel,398,84,"Queued",0xff5355f1)
    label(panel,220,113,"r_shadowview",0xffe6dbcc)
    label(panel,220,136,"1  Resolution     2  Refreshes",0xffe6dbcc)
    label(panel,220,158,"3  Unshadowed     4  Light overlap",0xffe6dbcc)
    label(panel,220,180,"5  Occlusion      6  Atlas",0xffe6dbcc)
    label(panel,220,202,"0  Normal         r_shadowfreeze 1 / 0",0xffe6dbcc)
}
