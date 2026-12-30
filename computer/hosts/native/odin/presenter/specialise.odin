package presenter

import d "../device"
import "core:slice"
import "core:fmt"
import "core:strings"
import "core:mem"

CANVAS_COMPILER :: #config(CANVAS_COMPILER,false)

import fields "../../../../engine/fields"
import pins "../../../../sdk/odin/pins"
when CANVAS_COMPILER {
    // Retain topology alone. The GPU reads the parameter column directly.
    observe_field :: proc(pane:^d.Pane, input:^Input) {
        for u in input.recording.rgba_uploads {
            if u.id!=input.payload { continue }
            if u.size.x!=pins.FIELD_WIDTH || u.size.y<2 || len(u.rgba)!=int(u.size.y)*size_of(pins.Row) ||
               !slice.equal(u.rgba[:4],[]byte{'F','F','G','1'}) {
                delete(pane.export_layout)
                pane.export_layout=nil
                continue
            }
            if len(pane.export_layout)!=len(u.rgba) {
                delete(pane.export_layout)
                pane.export_layout=make([]byte,len(u.rgba))
            }
            for i:=0; i<len(u.rgba); i+=size_of(pins.Row) {
                copy(pane.export_layout[i:i+16],u.rgba[i:i+16])
            }
        }
        for target in input.recording.images {
            if target.id==input.payload {
                delete(pane.export_layout)
                pane.export_layout=nil
            }
        }
    }

    // A receiver can carry committed graphs in the same typed row format
    // as a live pane. No shader text or resource handles come from a map.
    observe_applied :: proc(pane:^d.Pane,input:^Input) -> bool {
        for b in input.recording.buffers {
            if b.offset!=0 || len(b.data)<16 || len(b.data)%4!=0 { continue }
            words:=slice.reinterpret([]u32,b.data)
            if words[0]!=pins.FIELD_LIST || words[3]!=~pins.FIELD_LIST { continue }
            n:=int(words[1])
            if n<4 || n>len(words) || (n-4)%pins.FIELD_WIDTH!=0 { continue }
            data:=b.data[16:n*4]
            if slice.equal(data,pane.applied_layout) { continue }
            delete(pane.applied_layout)
            pane.applied_layout=slice.clone(data)
            return true
        }
        return false
    }

    specialise :: proc(h:^Host,pane:^d.Pane,input:^Input,feeds:[2][]byte,repaint:bool) {
        layouts:=feeds
        target:=fields.Target.Receiver
        if input.payload!=0 {
            if !repaint { observe_field(pane,input) }
            layouts={pane.export_layout,nil}
            target=.Preview
        }
        changed:=target==.Receiver && !repaint && observe_applied(pane,input)
        bank:=&pane.bank
        if len(bank.library.programs)==0 { return }
        if !changed && slice.equal(layouts[0],pane.linked_layout[0]) && slice.equal(layouts[1],pane.linked_layout[1]) &&
           (repaint || len(input.programs)==0) { return }
        for layout,i in layouts {
            delete(pane.linked_layout[i])
            pane.linked_layout[i]=slice.clone(layout)
        }
        if len(layouts[0])+len(layouts[1])+len(pane.applied_layout)==0 {
            bank.specialised_index=0
            d.unload(&bank.specialised)
            return
        }

        arena:mem.Dynamic_Arena
        mem.dynamic_arena_init(&arena)
        defer mem.dynamic_arena_destroy(&arena)
        previous:=context.allocator
        context.allocator=mem.dynamic_arena_allocator(&arena)
        original:=h.field_templates[int(target)]
        if original=="" {
            source,why:=fields.compile(target,{})
            if why!="" { fmt.eprintln("Bento template:",why); return }
            original=strings.clone(source,previous)
            h.field_templates[int(target)]=original
        }
        for p,i in bank.library.programs {
            if p.source.text!=original { continue }
            graphs:fields.Sources
            for bytes,j in layouts { graphs[j]=slice.reinterpret([]pins.Row,bytes) }

            saved:[dynamic]fields.Graph
            if target==.Receiver {
                rows:=slice.reinterpret([]pins.Row,pane.applied_layout)
                for len(rows)>0 {
                    count:=int(rows[0][1])
                    if count<2 || count>len(rows) { return }
                    append(&saved,rows[:count])
                    rows=rows[count:]
                }
            }
            variant,failure:=fields.compile(target,graphs,saved[:])
            if failure!="" { fmt.eprintln("Bento field:",failure); return }
            code:=p.source
            code.text,code.warm=variant,true
            context.allocator=previous
            message:[4096]byte
            if ok,log:=d.install(&bank.specialised,&h.screen.gpu,&h.programs,[]d.Source_Code{code},message[:]); !ok {
                fmt.eprintln("Bento pipeline:",log)
                return
            }
            bank.specialised_index=u32(i+1)
            return
        }
        // Unrecognised programs keep their own input semantics.
        bank.specialised_index=0
        d.unload(&bank.specialised)
    }
}
