// Standalone Pattern only links the document transport and its release pin.
package main

import "core:fmt"
import "core:os"
import "core:strconv"
import "core:strings"
import cfg "room:config"
import n "../../../core/network"
import "../../../server/game"

main :: proc() {
    if (len(os.args)!=3 && len(os.args)!=4) || os.args[1]!="document" {os.exit(2)}
    target:[3]u32le
    if len(os.args)==4 {
        fields:=strings.split(os.args[3],":",context.temp_allocator)
        if len(fields)!=3 {os.exit(2)}
        for field,i in fields {
            value,ok:=strconv.parse_u64(field,10)
            if !ok || value==0 || value>u64(max(u32)) {os.exit(2)}
            target[i]=u32le(value)
        }
    }
    pin:n.Digest
    data :: #load(#config(ROOM_PIN,"game.pin"))
    assert(len(data)==size_of(n.Digest))
    copy(pin[:],data)
    graph:game.Editor_Graph
    defer game.release_graph(&graph)
    for app in cfg.stitch_apps {graph.catalog[app.key]={app.name,app.layout}}
    for node in cfg.stitch_nodes {graph.panes[node.id]=node.app}
    graph.defaults=cfg.stitch_links[:]
    why:=game.editor(os.args[2],pin,&graph,target)
    if why=="performance closed" || why=="document access revoked" {
        // A terminal reply is distinct from an empty discovery poll.
        code:u8=255 if why=="performance closed" else 254
        _=game.write_pipe([]byte{code,255,255,255})
        return
    }
    if why!="" {fmt.eprintln(why);os.exit(1)}
}
