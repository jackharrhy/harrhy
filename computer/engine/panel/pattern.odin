package panel

import "core:fmt"
import "../../core/lua"
import "../../core/kv3"
import "../source"

// Parts and map generators use the same managed VM and accounting.
Script_Limits :: lua.Limits{memory=16*1024*1024, instructions=2_000_000}

@(private)
pattern :: proc(b: ^kv3.Builder, d: kv3.Document, script: string, limits: lua.Limits) -> string {
    stock := kv3.get(d,0,"stock_mm")
    if stock < 0 || d[stock].kind != .Vec3 { return "missing pattern stock" }
    size := d[stock].value.vector
    buf:[3][350]byte
    program:=fmt.aprintf("local stock=%sw=%s,h=%s,d=%s}\n%s","{",
        kv3.decimal_text(buf[0][:],size.x),kv3.decimal_text(buf[1][:],size.y),
        kv3.decimal_text(buf[2][:],size.z),script)
    rows,problem:=lua.run(program,limits)
    if problem != "" { return problem }
    if len(rows)==0 || rows[0].kind != .Array { return "part generator must return an array" }
    for i := 1; i < len(rows); i = rows[i].next {
        op := kv3.text(rows,i,"op")
        if op != "drill" && op != "bore" && op != "slot" && op != "pocket" && op != "contour" {
            return fmt.aprintf("unknown generated operation %s",op)
        }
        at := kv3.begin(b,"",.Object)
        kv3.put_text(b,"op",op)
        kv3.put_text(b,"label",kv3.text(rows,i,"label"))
        for key,j in ([2]string{"pos_mm","size_mm"}) {
            if j == 1 && (op=="drill" || op=="bore") { break }
            x,ok := kv3.as_number(rows,kv3.get(rows,i,"x" if j==0 else "w"))
            z,valid := kv3.as_number(rows,kv3.get(rows,i,"z" if j==0 else "d"))
            if !ok || !valid { return fmt.aprintf("generated %s missing %s",op,key) }
            kv3.put(b,key,.Vec2,{vector={x,z,0,0}})
        }
        for key in ([2]string{"depth","r"}) {
            if key=="r" && op!="drill" && op!="bore" { continue }
            v := source.number(rows,key,0,i)
            if !(v>0) { return fmt.aprintf("generated %s invalid %s",op,key) }
            kv3.put(b,"depth_mm" if key=="depth" else "r_mm",.Float,{vector={v,0,0,0}})
        }
        kv3.finish(b,at)
    }
    return ""
}
