package player

import "core:encoding/json"
import "core:fmt"
import "core:os"
import "core:strings"
import w "../../../../core/wasm"
import e "../../../../core/wasm/edge"
import "../session"
import "../processors"
import "../../../../sdk/odin/pins"

// Save only the parent layout and panel controls. Audio devices, sessions,
// Wasm memory, capabilities and live surface handles never cross this boundary.
Checkpoint :: #type proc "c"([^]byte,u32)->i32
Saved_Panel :: struct {port:u32,id:string,state:[]byte}
Saved_Rack :: struct {layout:[]byte,panels:[]Saved_Panel}

checkpoint :: proc(s:^w.Session,linked:Checkpoint=nil)->[]byte {
    if s.linked.init!=nil {
        if linked==nil { return nil }
        buf:=make([]byte,s.tx.size,context.temp_allocator)
        n:=linked(raw_data(buf),s.tx.size)
        if n<=0 || int(n)>len(buf) { return nil }
        return buf[:n]
    }
    e.budget(&s.guest,processors.DSP_FUEL)
    n,res:=e.invoke(&s.guest,"fe_wasm_checkpoint")
    if res.code!=0 || n==0 || n>s.tx.size { return nil }
    return e.view(s.guest.memory)[s.tx.at:][:n]
}

local_panel :: proc(flags:u32) -> bool {
    outputs :: pins.AUDIO_OUT|pins.AUDIO_SINK|pins.IMAGE_OUT|pins.MASK_OUT|pins.MATERIAL_OUT|pins.BENTO_OUT
    foreign_pane :: 32
    return flags&foreign_pane==0 && flags&outputs!=0
}

store_rack :: proc(d:^Desktop)->bool {
    if d.profile=="" || d.faults!=0 || !d.root.stream.ready { return true }
    tmp:=context.temp_allocator
    panels:=make([dynamic]Saved_Panel,0,len(d.slots),tmp)
    for s,i in d.slots {
        if s.state==session.EMPTY { continue }
        if s.secret || !local_panel(s.pins) || s.state!=session.LIVE { return true }
        data:=checkpoint(d.panes[i].guest,d.panes[i].checkpoint)
        if len(data)==0 { return false }
        append(&panels,Saved_Panel{u32(i),d.display.apps[s.app].info.id,data})
    }
    if len(panels)==0 && !d.restored { return true }
    layout:=checkpoint(d.root.guest,d.checkpoint)
    if len(layout)==0 { return false }
    data,err:=json.marshal(Saved_Rack{layout,panels[:]},allocator=tmp)
    if err!=nil { return false }
    f,issue:=os.create_temp_file(os.dir(d.profile),".patch-*")
    if issue!=nil { return false }
    name:=strings.clone(os.name(f),tmp)
    written,problem:=os.write(f,data)
    if os.close(f)!=nil || problem!=nil || written!=len(data) || os.rename(name,d.profile)!=nil {
        os.remove(name)
        return false
    }
    return true
}

restore_panels :: proc(d:^Desktop,saved:Saved_Rack)->string {
    for panel in saved.panels {
        if panel.port>=session.PORTS || len(panel.state)==0 { return "invalid saved panel" }
        reserve_pane(d,panel.port)
        if d.slots[panel.port].state!=session.EMPTY { return "duplicate saved port" }
        id:="editor" if panel.id=="bentopad" else panel.id
        for app,i in d.display.apps {
            if app.info.id!=id || !local_panel(app.info.flags) { continue }
            control(d,{op=1,port=panel.port,arg0=u32(i),arg1=app.info.width,arg2=app.info.height},panel.state)
            break
        }
        if d.slots[panel.port].state!=session.BOOTING { return fmt.tprintf("cannot restore panel %s",panel.id) }
    }
    return ""
}
