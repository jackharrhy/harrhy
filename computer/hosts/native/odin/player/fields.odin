package player

import "core:slice"
import e "../../../../core/wasm/wasmtime"
import controls "../../../../sdk/odin/controls"
import "../../../../sdk/odin/pins"
import "../processors"
import session "../../../../shared/session"

collect_fields :: proc(d:^Desktop)->string {
    clear(&d.field_reports)
    for slot,i in d.slots {
        if slot.state!=session.LIVE || slot.pins&pins.CONTROLS==0 || slot.secret {continue}
        pane:=&d.panes[i]
        if pane.remote!=nil || pane.guest==nil {continue}
        if pane.parameter==nil && pane.guest.linked.init!=nil {return "missing native cart field export"}
        if pane.parameter==nil {e.budget(&pane.guest.guest,processors.DSP_FUEL)}
        read :: proc(p:^Pane,j:u32)->(u32,bool) {
            if p.parameter!=nil {return p.parameter(controls.SCHEMA,j),true}
            value,rc:=e.invoke(&p.guest.guest,"fe_cart_parameter",controls.SCHEMA,j)
            return value,rc.code==0
        }
        count,ok:=read(pane,0)
        if !ok || int(count)>len(d.display.apps[slot.app].image.cart)/size_of(controls.Field) {
            return "invalid cart field table"
        }
        for k in 0..<count {
            append(&d.field_reports,u32le(i),u32le(slot.epoch))
            for j in 0..<controls.STRIDE {
                value,valid:=read(pane,1+k*controls.STRIDE+u32(j))
                if !valid {return "invalid cart field"}
                append(&d.field_reports,u32le(value))
            }
        }
    }
    d.root.guest.files["mnt/pin/fields"]=slice.reinterpret([]byte,d.field_reports[:])
    return ""
}
