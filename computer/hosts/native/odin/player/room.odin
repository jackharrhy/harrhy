package player

import "../../../../engine/mapdata"

import "../../../../server/game"
import w "../../../../core/wasm"

Room :: struct {
    client: game.Client,
    view: Player,
    config: mapdata.Launch,
    document, preview: []byte,
}

open_room :: proc(r:^Room,invite:string,image:Image,mounts:^[dynamic]w.Mount)->string {
    c:=&r.client
    if why:=game.join(c,invite,image.expected); why!="" {return why}
    ok:bool
    r.document,ok=game.read_mount(c,0,context.allocator)
    if !ok {return "missing room document"}
    r.preview,ok=game.read_mount(c,1,context.allocator)
    if !ok {return "missing room preview"}
    r.config=mapdata.session_launch(c.seats,c.seat,c.spawn_seed,c.marker,c.hosted)
    append(mounts,w.Mount{"mnt/net/input",c.command[:]},
                  w.Mount{"mnt/launch",r.config[:]},
                  w.Mount{"mnt/document",r.document},w.Mount{"mnt/source",r.document},
                  w.Mount{"mnt/preview",r.preview})
    if len(c.room)>0 {append(mounts,w.Mount{"mnt/map",c.room[:]})}
    r.view={link=c,step=game.step,propose=game.propose,canvas_ack=game.canvas_ack}
    return ""
}

close_room :: proc(r:^Room) {
    if r==nil {return}
    game.leave(&r.client)
    delete(r.document)
    delete(r.preview)
    free(r)
}
