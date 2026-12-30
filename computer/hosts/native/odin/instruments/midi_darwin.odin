package instruments

import "base:intrinsics"
import "base:runtime"
import "core:mem"
import "core:sync"
import "core:time"
import cf "core:sys/darwin/CoreFoundation"
import "../platform"
import patch "../../../../shared/chip"

when #config(COMPUTER_PRESENTER,false) {
    foreign import midi "system:CoreMIDI.framework"
    foreign midi {
        MIDIClientCreate :: proc(name:cf.StringRef, notify:proc "c"(rawptr,rawptr), data:rawptr, client:^u32)->i32 ---
        MIDIClientDispose :: proc(client:u32)->i32 ---
        MIDIInputPortCreate :: proc(client:u32, name:cf.StringRef, read:proc "c"(^u32,rawptr,rawptr), data:rawptr, port:^u32)->i32 ---
        MIDIPortConnectSource :: proc(port,endpoint:u32, source:rawptr)->i32 ---
        MIDIPortDisconnectSource :: proc(port,endpoint:u32)->i32 ---
        MIDIGetNumberOfSources :: proc()->int ---
        MIDIGetSource :: proc(index:int)->u32 ---
        MIDIObjectGetIntegerProperty :: proc(obj:u32, prop:cf.StringRef, value:^u32)->i32 ---
        MIDIObjectGetStringProperty :: proc(obj:u32, prop:cf.StringRef, value:^cf.StringRef)->i32 ---
        kMIDIPropertyUniqueID,kMIDIPropertyDisplayName,kMIDIPropertyOffline:cf.StringRef
    }

    Midi_Source :: struct {uid,endpoint:u32}
    Midi_Input :: struct {
        client,port,selected:u32, // 0 listens to all, max(u32) to none
        changed,armed:bool,
        checked:time.Tick,
        sources,connected:[dynamic]Midi_Source,
        owner:[16][128]u32,
        pedal:[16]u32,
        messages:u32,
        preferences:string,
        save_failed:bool,
    }

    midi_changed :: proc "c"(_:rawptr, data:rawptr) {
        intrinsics.atomic_store(&(^Midi_Input)(data).changed,true)
    }

    foreign import system "system:System"
    foreign system {
        mach_absolute_time :: proc()->u64 ---
        mach_timebase_info :: proc(info:^[2]u32)->i32 ---
    }
    // Convert a host tick delta, avoiding a shared epoch assumption.
    packet_ns :: proc(stamp:u64)->i64 {
        now:=time.tick_now()._nsec
        if stamp==0 {return now}
        scale:[2]u32
        if mach_timebase_info(&scale)!=0 || scale[1]==0 {return now}
        ticks:=i64(stamp)-i64(mach_absolute_time())
        return now+i64(f64(ticks)*f64(scale[0])/f64(scale[1]))
    }
    midi_receive :: proc "c"(list:^u32,data,source:rawptr) {
        context=runtime.default_context()
        s:=(^Sound)(data)
        m:=&s.midi
        uid:=u32(uintptr(source))
        sync.mutex_lock(&s.key_lock)
        defer sync.mutex_unlock(&s.key_lock)
        if !s.armed {return}
        accepted:=false
        for src in m.connected {if src.uid==uid {accepted=true; break}}
        if !accepted {return}
        ptr:=uintptr(list)+4
        for _ in 0..<list^ {
            // MIDIPacket has a 64-bit timestamp, a 16-bit length and
            // variable data. MIDIPacketNext aligns to four bytes on ARM.
            stamp:u64
            mem.copy_non_overlapping(&stamp,rawptr(ptr),8)
            ns:=packet_ns(stamp)
            n:=int((^u16)(ptr+8)^)
            bytes:=(cast([^]u8)(ptr+10))[:n]
            ptr+=uintptr(n+10)
            when ODIN_ARCH==.arm64 {ptr=(ptr+3)&~uintptr(3)}
            for i:=0; i<n; {
                status:=u32(bytes[i])
                i+=1
                if status<0x80 || status>=0xf8 {continue}
                if status>=0xf0 {break}
                kind,ch:=status&0xf0,status&15
                count:=1 if kind==0xc0 || kind==0xd0 else 2
                if i+count>n {break}
                a:=u32(bytes[i]&127)
                b:=u32(bytes[i+1]&127) if count==2 else 0
                i+=count
                if kind==0x90 && b!=0 {m.owner[ch][a]=uid}
                else if kind==0x80 || kind==0x90 {
                    if m.owner[ch][a]!=uid {continue}
                    m.owner[ch][a]=0
                } else if kind==0xb0 && a==64 {m.pedal[ch]=uid if b>=64 else 0}
                patch.enqueue(&s.mixer.chip,status|a<<8|b<<16,ns)
                intrinsics.atomic_add(&m.messages,u32(1))
            }
        }
    }

    close_midi :: proc(m:^Midi_Input) {
        delete(m.preferences)
        if m.client!=0 {MIDIClientDispose(m.client)}
        delete(m.connected)
        delete(m.sources)
        m^={}
    }

    // Driver calls must never hold the callback lock. Retire only notes
    // whose last attack belonged to the removed source.
    disconnect :: proc(s:^Sound,i:int) {
        m:=&s.midi
        src:=m.connected[i]
        MIDIPortDisconnectSource(m.port,src.endpoint)
        sync.mutex_lock(&s.key_lock)
        defer sync.mutex_unlock(&s.key_lock)
        unordered_remove(&m.connected,i)
        for &channel,ch in m.owner {
            if m.pedal[ch]==src.uid {
                patch.enqueue(&s.mixer.chip,0xb0|u32(ch)|64<<8,time.tick_now()._nsec)
                m.pedal[ch]=0
            }
            for &id,note in channel {
                if id!=src.uid {continue}
                patch.enqueue(&s.mixer.chip,0x80|u32(ch)|u32(note)<<8,time.tick_now()._nsec)
                id=0
            }
        }
    }

    update_midi :: proc(s:^Sound) {
        m:=&s.midi
        changed:=intrinsics.atomic_exchange(&m.changed,false)
        if !changed && s.armed==m.armed && time.tick_since(m.checked)<time.Second {return}
        m.checked=time.tick_now()
        m.armed=s.armed
        if m.client==0 {
            if !m.armed {return}
            name:=cf.STR("Stitch")
            if MIDIClientCreate(name,midi_changed,m,&m.client)!=0 {return}
            if MIDIInputPortCreate(m.client,name,midi_receive,s,&m.port)!=0 {
                MIDIClientDispose(m.client)
                m.client=0
                return
            }
        }
        clear(&m.sources)
        for i in 0..<MIDIGetNumberOfSources() {
            endpoint:=MIDIGetSource(i)
            uid,offline:u32
            if endpoint==0 || MIDIObjectGetIntegerProperty(endpoint,kMIDIPropertyUniqueID,&uid)!=0 {continue}
            MIDIObjectGetIntegerProperty(endpoint,kMIDIPropertyOffline,&offline)
            if offline==0 {append(&m.sources,Midi_Source{uid,endpoint})}
        }
        for i:=len(m.connected)-1;i>=0;i-=1 {
            src:=m.connected[i]
            keep:=false
            if m.armed && (m.selected==0 || m.selected==src.uid) {
                for candidate in m.sources {if candidate==src {keep=true; break}}
            }
            if !keep {disconnect(s,i)}
        }
        if !m.armed || m.selected==max(u32) {return}
        for src in m.sources {
            if m.selected!=0 && m.selected!=src.uid {continue}
            connected:=false
            for old in m.connected {if old==src {connected=true; break}}
            if connected {continue}
            if MIDIPortConnectSource(m.port,src.endpoint,rawptr(uintptr(src.uid)))==0 {
                sync.mutex_lock(&s.key_lock)
                append(&m.connected,src)
                sync.mutex_unlock(&s.key_lock)
            }
        }
    }
}

when #config(COMPUTER_PRESENTER,false) {
    // sys/audio: six timing words, then selected output and input IDs,
    // active output, connected inputs, activity, flags and label records.
    device_report :: proc(s:^Sound,request,id:u32,out:^[^]u8)->int {
        query :: max(u32)
        m:=&s.midi
        p:=&s.playback
        period:=request
        accepted:=true
        switch request {
        case query-1:
            period=query
            uid:=platform.output_uid(id)
            accepted=(id==0 || uid!="") && platform.select_output(p,id)
            if accepted {
                delete(p.preferred_uid)
                p.preferred_uid=uid
            } else {delete(uid)}
        case query-2:
            period=query
            accepted=id==0 || id==max(u32)
            for src in m.sources {if src.uid==id {accepted=true}}
            if accepted {
                m.selected=id
                intrinsics.atomic_store(&m.changed,true)
            }
        }
        update_midi(s)
        info:=platform.device_settings(p,period)
        if period!=query {accepted=period!=0 && info[0]==period}
        if request!=query && accepted && m.preferences!="" {
            if period!=query {p.period=period}
            m.save_failed=!save_preferences(s)
        }
        current:u32
        if p.output!=nil {current=p.output.unit.device}
        selected:=p.device
        if selected==0 && p.preferred_uid!="" {selected=max(u32)}
        extra:=[6]u32{selected,m.selected,current,u32(len(m.connected)),intrinsics.atomic_load(&m.messages),
            u32(s.armed)|u32(!accepted)<<1|u32(m.client!=0)<<2|u32(m.save_failed)<<7}
        clear(&s.settings)
        append(&s.settings,..mem.slice_to_bytes(info[:]))
        append(&s.settings,..mem.slice_to_bytes(extra[:]))
        platform.output_devices(&s.settings)
        for src in m.sources {
            label:cf.StringRef
            if MIDIObjectGetStringProperty(src.endpoint,kMIDIPropertyDisplayName,&label)==0 && label!=nil {
                platform.device_label(&s.settings,2,src.uid,label)
            }
        }
        out^=raw_data(s.settings)
        return len(s.settings)
    }
}
