package player

import "../processors"
import audio "../audio"
import "core:slice"
import "core:time"
import e "../../../../core/wasm/wasmtime"
import "../../../../shared/chip"
import guest_ports "../../../../shared/guest"
import "../../../../sdk/odin/pins"
import patch_data "../../../../sdk/odin/audio"
import "../instruments"
import "../platform"
import session "../../../../shared/session"

// Only the control thread accesses the desktop and compiles portable code.
// Each voice has private memory, statistics and call scratch on the mixer.
empty_document:[1]byte

Rack :: struct {
    next_id:u32,
    has_focus:bool,
    listeners:[dynamic][3]u32,
    sound: ^instruments.Sound,
    nodes: [dynamic]chip.Node,
    cables: [dynamic]chip.Cable,
    pool: processors.Pool,
    muted: bool,
    phase:f64,
    peak:f32,
    focus: u32,
    reports:[dynamic]byte,
    cursors:[dynamic][3]u32le,
}

close_rack :: proc(r:^Rack) {
    if r.sound!=nil {instruments.destroy(r.sound)}
    delete(r.listeners)
    processors.destroy(&r.pool)
    delete(r.nodes)
    delete(r.reports)
    delete(r.cursors)
    delete(r.cables)
}

publish_monitor :: proc(d:^Desktop,pane:^Pane,port:u32) {
    s:=&d.slots[port]
    if s.pins&(pins.AUDIO_OUT|pins.AUDIO_SINK)==0 { return }
    c:=&d.bus.sound.mixer.chip
    if d.bus==&d.rack {pane.audio_id=port}
    else if pane.audio_id==0 {return}
    id,epoch:=pane.audio_id,s.epoch
    if pane.document_only {
        id,epoch=pane.document_port,pane.document_epoch
        if epoch==0 {return}
    }
    count:=chip.monitor(c,id,epoch,nil)
    if count==0 {
        if len(pane.monitor) != 0 {
            guest_ports.provide(&pane.guest.resources, "mnt/pin/monitor", {})
            clear(&pane.monitor)
        }
        return
    }
    if resize(&pane.monitor,count) != nil {
        guest_ports.provide(&pane.guest.resources, "mnt/pin/monitor", {})
        return
    }
    chip.monitor(c,id,epoch,pane.monitor[:])
    guest_ports.provide(&pane.guest.resources, "mnt/pin/monitor", {.Read}, slice.reinterpret([]byte,pane.monitor[:]))
}

// Keep local handles for panel reports. Only the device graph sees the
// flat, stable port leases shared by all descendants of this desktop.
collect_patch :: proc(d:^Desktop,parent_mute:bool,armed:^bool) -> string {
    r:=d.bus
    muted:=parent_mute || d.rack.muted
    clear(&d.rack.reports)
    clear(&d.rack.cursors)
    // A room with a physical speaker accepts audio only through its jack.
    // Personal desktops and rooms without a rig keep their local mixer.
    speaker:[32]byte
    for jack in d.canvas.sockets {if jack.pin==pins.SPEAKER {speaker=jack.name;break}}
    for s,i in d.slots {
        if s.state!=session.LIVE || s.pins&(pins.AUDIO_OUT|pins.AUDIO_SINK)==0 { continue }
        connected:=speaker[0]==0 || d.panes[i].terminal==speaker
        id:=&d.panes[i].audio_id
        if r==&d.rack {id^=u32(i)}
        else if id^==0 {
            if r.next_id==max(u32) {return "exhausted device port leases"}
            r.next_id=max(u32(session.PORTS),r.next_id+1)
            id^=r.next_id
        }
        n:=chip.Node{port=id^,key=u32(i),epoch=s.epoch,sink=u32(connected && !muted && s.pins&pins.AUDIO_SINK!=0)}
        if n.sink!=0 && r!=&d.rack {append(&r.listeners,[3]u32{n.port,n.epoch,d.canvas.attenuation})}
        pane:=d.panes[i].guest
        r.pool.sources[n.port]={s.epoch,pane.offer.pages,pane.files["dsp.wasm"]}
        if data,ok:=pane.files["dsp.data"]; ok {r.pool.assets[n.port]=data}
        if pane.linked.init!=nil {
            parameter:=d.panes[i].parameter
            if parameter==nil { return "missing DSP parameter export" }
            for &word,k in n.words { word=parameter(0x31505344,u32(k)) }
            if d.panes[i].native_dsp { r.pool.native[n.port]=true }
        } else {
            vm:=&pane.guest
            e.budget(vm,processors.DSP_FUEL)
            for &word,k in n.words {
                value,rc:=e.invoke(vm,"fe_cart_parameter",0x31505344,u32(k))
                if rc.code!=0 { return "missing DSP parameter export" }
                word=value
            }
        }
        if n.words[0]&patch_data.CHECKPOINT_ASSET!=0 {
            child:=&d.panes[i]
            n.key=n.words[2]
            if child.asset_snapshot==nil && len(child.restore_asset)>0 {deliver_asset(child)}
            if child.asset_snapshot==nil || child.asset_revision!=n.key {
                data:=checkpoint(pane,child.checkpoint)
                if len(data)==0 {return "DSP checkpoint unavailable"}
                delete(child.asset_snapshot)
                child.asset_snapshot=slice.clone(data)
                child.asset_revision=n.key
            }
            r.pool.assets[n.port]=child.asset_snapshot
        }
        if d.canvas.board==0 && s.pins&(1<<21)!=0 && n.words[0]&256!=0 { armed^=true }
        if d.canvas.board!=0 {
            asset:=d.panes[i].asset_snapshot
            meta:=[6]u32le{u32le(i),u32le(n.epoch),u32le(n.words[0]>>8&1),u32le(n.words[1]),u32le(n.words[4]),u32le(len(asset))}
            head:=transmute([24]byte)meta
            append(&d.rack.reports,..head[:])
            append(&d.rack.reports,..asset)
        }
        if monitor:=d.panes[i].monitor; len(monitor)>0 {
            append(&d.rack.cursors,[3]u32le{u32le(i),u32le(s.epoch),u32le(monitor[0])})
        }
        child:=&d.panes[i]
        child.document_only=n.words[0]&patch_data.DOCUMENT_ONLY!=0
        if child.document_only {
            child.document_epoch=0
            continue
        }
        if n.words[0]&patch_data.BORROW_DOCUMENT!=0 {
            // The cart stays silent until an actual document is connected.
            n.key=0
            r.pool.assets[n.port]=empty_document[:]
        }
        append(&r.nodes,n)
    }
    d.root.guest.files["mnt/pin/cursors"]=slice.reinterpret([]byte,d.rack.cursors[:])
    if d.canvas.board!=0 { d.root.guest.files["mnt/pin/panels"]=d.rack.reports[:] }
    for link,index in d.links {
        if d.graph.backends[index]!=.DSP { continue }
        src,dst:=d.slots[link.src_port],d.slots[link.dst_port]
        if src.state!=session.LIVE || dst.state!=session.LIVE || src.epoch!=link.src_epoch || dst.epoch!=link.dst_epoch { continue }
        from,to:=&d.panes[link.src_port],&d.panes[link.dst_port]
        if to.document_only {continue}
        if from.document_only {
            for &n in r.nodes {
                if n.port!=to.audio_id || n.words[0]&patch_data.BORROW_DOCUMENT==0 || (n.words[0]&255)!=link.dst_pin/16+1 {continue}
                if to.document_port!=from.audio_id || to.document_epoch!=src.epoch || to.document_serial!=from.asset_revision {
                    to.document_port,to.document_epoch,to.document_serial=from.audio_id,src.epoch,from.asset_revision
                    to.document_key=max(1,to.document_key+1)
                }
                n.key=to.document_key
                r.pool.assets[n.port]=from.asset_snapshot
                from.document_port,from.document_epoch=n.port,n.epoch
            }
            continue
        }
        append(&r.cables,chip.Cable{d.panes[link.src_port].audio_id,link.src_pin/16,d.panes[link.dst_port].audio_id,link.dst_pin/16})
    }
    for &pane,i in d.panes {
        if pane.desktop!=nil && !d.slots[i].paused {
            if why:=collect_patch(pane.desktop,muted,armed);why!="" {return why}
        }
    }
    return ""
}

update_patch :: proc(d:^Desktop,elapsed_ms:f64=0) -> string {
    r:=&d.rack
    clear(&r.nodes)
    clear(&r.listeners)
    clear(&r.cables)
    clear(&r.pool.sources)
    clear(&r.pool.assets)
    clear(&r.pool.native)
    armed:=false
    if why:=collect_patch(d,false,&armed);why!="" {return why}
    if r.next_id!=0 {slice.sort_by(r.nodes[:],proc(a,b:chip.Node)->bool{return a.port<b.port})}
    s:=r.sound
    loader:=processors.loader(&r.pool)
    if !chip.bake(&s.mixer.chip,r.nodes[:],r.cables[:],loader) { return "DSP graph rejected" }
    chip.locate(&s.mixer.chip,d.canvas.attenuation)
    for row in r.listeners {chip.locate_output(&s.mixer.chip,row[0],row[1],row[2])}
    instruments.arm(s,d.standalone && armed)
    if d.audible {
        if s.probe.audition {
            platform.update(&s.playback,&s.mixer,&s.probe)
        } else {
            if d.standalone {instruments.update_midi(s)}
            platform.update(&s.playback,&s.mixer)
        }
    } else if len(r.nodes)>0 {
        // Match the 48 kHz chip clock in silent replay, carrying fractional
        // frames between simulation ticks regardless of the display rate.
        r.phase+=elapsed_ms*48
        chip.present(&s.mixer.chip,time.tick_now()._nsec/1000-i64(r.phase*1000/48))
        samples:[chip.QUANTUM*2]f32
        for r.phase>=1 {
            frames:=int(min(f64(chip.QUANTUM),r.phase))
            block:=samples[:2*frames]
            for &x in block {x=0}
            chip.render(&s.mixer.chip,block)
            audio.room_mix(&s.mixer,block)
            for value in block {r.peak=max(r.peak,abs(value))}
            r.phase-=f64(frames)
        }
    }
    return ""
}
