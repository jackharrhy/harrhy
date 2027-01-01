package main

import le "core:encoding/endian"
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
    ok:=session.publish_graph(&g,slots)
    assert(ok)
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

Samples :: [41]f64

report :: proc(label:string,n,items:int,times:^Samples) {
    slice.sort(times[:])
    fmt.printf("%s %d (%d entries)   p50 %.3f us   p95 %.3f us\n",label,n,items,times[20],times[38])
}

rewire :: proc(n:int) {
    slots:=make([]session.Slot,n)
    defer delete(slots)
    for &s,i in slots {
        s={name="prism",offer=res.LOCAL,epoch=u32(i+1),state=session.LIVE,inputs="image:in",pins=pins.IMAGE_OUT}
    }
    g:session.Graph
    defer session.destroy_graph(&g)
    request:[64]byte
    commands:=[2]string{"connect /proc/0/out/image /proc/2/in/in","connect /proc/1/out/image /proc/2/in/in"}
    // Use complete pairs so the first edit in each batch also changes the source.
    repeats:=2*max(1,520/n)
    for edit in ([2]bool{true,false}) {
        samples:Samples
        for batch in -1..<len(samples) {
            start:=time.tick_now()
            for i in 0..<repeats {
                if edit {
                    le.put_u64(request[:],.Little,g.revision)
                    size:=copy(request[8:],commands[i%2])
                    session.graph_request(&g,slots,request[:8+size],false)
                }
                ok:=session.publish_graph(&g,slots)
                assert(ok && len(g.links)==1 && (!edit || g.links[0].src_port==u32(i%2)))
            }
            if batch>=0 {samples[batch]=f64(time.tick_since(start))/f64(repeats)/1e3}
        }
        report("rewire" if edit else "unchanged",n,len(g.ns.entries),&samples)
    }
}

listing :: proc(n,children:int) {
    ns:res.Namespace
    defer res.destroy(&ns)
    for i in 0..<n {
        key:=i*317%n if n==children else i%children
        buf:[64]byte
        path:=fmt.bprintf(buf[:],"proc/n%05d/p%d",key,i)
        _,status:=res.publish(&ns,1,path,{.Read},{})
        assert(status==.Ok)
    }
    samples:Samples
    repeats:=max(1,8192/n)
    for batch in -1..<len(samples) {
        start:=time.tick_now()
        for _ in 0..<repeats {
            names,status:=res.list(&ns,1,"/proc")
            assert(status==.Ok && len(names)==children)
            delete(names)
        }
        if batch>=0 {samples[batch]=f64(time.tick_since(start))/f64(repeats)/1e3}
    }
    report("children",children,n,&samples)
}

main :: proc() {
    for n in ([3]int{10,64,256}) {bench(n)}
    for n in ([3]int{13,64,256}) {rewire(n)}
    for n in ([3]int{32,256,4096}) {listing(n,n)}
    listing(4096,33)
}
