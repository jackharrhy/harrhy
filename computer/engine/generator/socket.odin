package generator

import "../../core/kv3"
import "../source"

// Point sockets rotate with the parent. Moving solids use world-axis
// collision bounds so reject a rotated frame until the solver supports it.
socket :: proc(frame: Frame, args: kv3.Document) -> (kv3.Document,string) {
    if frame.local || len(args)<3 || args[0].count!=2 || args[1].kind!=.String || args[2].kind!=.Object {
        return nil,"g/socket requires a name and a pose on a world generator"
    }
    name,_ := kv3.as_string(args,1)
    if name=="" { return nil,"empty socket name" }
    b: kv3.Builder
    root := kv3.begin(&b,"",.Object)
    kv3.put_text(&b,"kind","socket")
    kv3.put_text(&b,"name",name)
    mask := 0
    lo,hi: Point
    for i:=3; i<args[2].next; i=args[i].next {
        key := args[i].key
        p,ok := source.point(args,i)
        if !ok || !finite(p) { return nil,"invalid socket vector" }
        switch key {
        case "pos": mask |= 1
        case "min": mask |= 2; lo=p
        case "max": mask |= 4; hi=p
        case "axis":
        case "terminal": key="terminal_pos"
        case: return nil,"unknown socket field"
        }
        p = rotate(p,frame.angles)
        if key!="axis" { p+=frame.origin }
        kv3.put_point(&b,key,p)
    }
    if mask!=1 && mask!=6 { return nil,"socket requires pos or min and max" }
    if mask==6 && (frame.angles!={} || lo.x>=hi.x || lo.y>=hi.y || lo.z>=hi.z) {
        return nil,"socket bounds must be positive and axis aligned"
    }
    kv3.finish(&b,root)
    return b.nodes[:],""
}
