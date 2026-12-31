package cartridge

import "core:fmt"
import "core:strings"
import "../../core/kv3"

// The picker only reads the compiled choices. Keep the authored UI alongside
// the other bake inputs, outside every player's document arena.
@(private)
radial :: proc(b:^Build) -> string {
    file:=load(b,.Shared,"data/ui/radial.fui")
    if b.err!="" { return b.err }
    d,err:=kv3.parse(string(file.data))
    if err.line!=0 { return fmt.aprintf("radial.fui:%d:%d %s",err.line,err.col,err.message) }
    modes:=kv3.get(d,0,"modes")
    if modes<0 || d[modes].kind!=.Array || d[modes].count==0 { return "missing radial modes" }
    out:=&b.profile
    strings.write_string(out,"Radial_Choice :: struct { id,label,kind,action:string, color:u32, preset:string }\n")
    strings.write_string(out,"radial_radii := [5]f32{")
    for key in ([?]string{"hub_radius","inner_r0","inner_r1","outer_r0","outer_r1"}) {
        value,ok:=kv3.as_number(d,kv3.get(d,0,key))
        if !ok || !(value>0 && value<1e5) { return fmt.aprintf("invalid radial %s",key) }
        literal(out,value)
        strings.write_byte(out,',')
    }
    strings.write_string(out,"}\nradial_modes := [?]Radial_Choice{\n")
    for i:=modes+1;i<d[modes].next;i=d[i].next { radial_choice(out,d,i) }
    strings.write_string(out,"}\nradial_items := [?][]Radial_Choice{\n")
    for i:=modes+1;i<d[modes].next;i=d[i].next {
        strings.write_string(out,"{\n")
        if j:=kv3.get(d,i,"items"); j>=0 {
            if d[j].kind!=.Array { return "invalid radial items" }
            for k:=j+1;k<d[j].next;k=d[k].next { radial_choice(out,d,k) }
        }
        strings.write_string(out,"},\n")
    }
    strings.write_string(out,"}\n")
    return ""
}

@(private)
radial_choice :: proc(out:^Text,d:kv3.Document,i:int) {
    color:=u32(0xffbcc2c6)
    if a:=kv3.get(d,i,"accent"); a>=0 && d[a].kind==.Color {
        color=0xff000000
        for j in 0..<3 { color |= u32(255*clamp(d[a].value.vector[j],0,1)) << uint(8*j) }
    }
    fmt.sbprintf(out,"{{%q,%q,%q,%q,%d,%q}},\n",kv3.text(d,i,"id"),kv3.text(d,i,"label"),
                 kv3.text(d,i,"kind"),kv3.text(d,i,"action"),color,kv3.text(d,i,"preset"))
}
