package main

import "core:fmt"
import "core:time"
import "core:slice"
import session "../../../shared/session"
import res "../../../shared/resource"
import "../../../sdk/odin/pins"

// Identical sockets, epochs and liveness on both paths. The caller still
// checks attachment when binding a GPU view. No lookup into guest memory.
bench :: proc(n:int) {
    slots:=make([]session.Slot,n+1)
    defer delete(slots)
    g:session.Graph
    defer session.destroy_graph(&g)
    for &s,i in slots {
        s={name="view",offer=res.LOCAL,epoch=u32(i)+1,state=session.LIVE,attached=true,
           inputs="image:in",pins=pins.IMAGE_OUT}
        if i!=0 {
            result:=session.apply_change(&g,slots,{.Connect,0,pins.IMAGE,u32(i),pins.IMAGE+1,-1})
            assert(result.changed)
        }
    }
    start:=time.tick_now()
    session.publish_graph(&g,slots)
    publish_us:=f64(time.tick_since(start))/1e3
    table:=session.Table{g.links[:],u32(len(g.links))}
    samples:[2][9]f64
    repeats:=100000/n
    for j in 0..<len(samples[0]) {
        for k in 0..<2 {
            mode:=(k+j)%2
            checksum:=0
            begin:=time.tick_now()
            for _ in 0..<repeats {
                for dst in 1..=n {
                    if mode==0 {
                        src:=session.source(&slots,&table,u32(dst),0)
                        if src>=0 && slots[src].attached {checksum+=int(src)+1}
                    } else {
                        wire,backend:=session.input_route(&g,u32(dst),0)
                        if backend==.GPU && slots[wire.src_port].attached && slots[wire.src_port].epoch==wire.src_epoch &&
                            slots[dst].epoch==wire.dst_epoch {checksum+=int(wire.src_port)+1}
                    }
                }
            }
            samples[mode][j]=f64(time.tick_since(begin))/f64(repeats*n)
            assert(checksum==repeats*n)
        }
    }
    for &a in samples {slice.sort(a[:])}
    fmt.printf("%d wires   scan %.1f ns   resolved %.1f ns   first publication %.1f us\n",n,samples[0][4],samples[1][4],publish_us)
}

main :: proc() {
    for n in ([3]int{10,64,256}) {bench(n)}
}
