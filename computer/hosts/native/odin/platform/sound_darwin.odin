// AudioQueue pre-enqueues several buffers beyond the application ring.
// HALOutput calls us directly and converts to the selected device format.
package platform

import "base:intrinsics"
import "base:runtime"
import "core:mem"
import "core:math"
import "core:os"
import "core:strconv"
import "core:fmt"
import cf "core:sys/darwin/CoreFoundation"
import au "vendor:darwin/AudioToolbox"
import audio "../audio"

Darwin_Output :: struct {
    handle:au.Unit,
    device:u32,
    requested:bool,
}

// Core Audio can share device settings. Only explicit requests may change
// them. Track the first opener and restore on the final close if unchanged.
period_lease:struct {device,prior,actual,users:u32}
DEFAULT_OUTPUT :: 0x644f7574 // dOut
BUFFER_FRAMES :: 0x6673697a // fsiz
BUFFER_RANGE :: 0x66737a23 // fsz#
NOMINAL_RATE :: 0x6e737274 // nsrt
GLOBAL :: 0x676c6f62 // glob

foreign import ca "system:CoreAudio.framework"
foreign ca {
    AudioObjectSetPropertyData :: proc(id:u32,address:^[3]u32,qsize:u32,qualifier:rawptr,size:u32,data:rawptr)->i32 ---
    AudioObjectGetPropertyDataSize :: proc(id:u32,address:^[3]u32,qsize:u32,qualifier:rawptr,size:^u32)->i32 ---
    AudioObjectGetPropertyData :: proc(id:u32,address:^[3]u32,qsize:u32,qualifier:rawptr,size:^u32,data:rawptr)->i32 ---
}

@(private)
read_property :: proc(id,selector:u32,out:^$T)->bool {
    address:=[3]u32{selector,GLOBAL,0}
    size:=u32(size_of(T))
    return AudioObjectGetPropertyData(id,&address,0,nil,&size,out)==0 && size==size_of(T)
}

@(private)
set_period :: proc(device,frames:u32)->bool {
    addr:=[3]u32{BUFFER_FRAMES,GLOBAL,0}
    value:=frames
    return AudioObjectSetPropertyData(device,&addr,0,nil,size_of(value),&value)==0
}

@(private)
request_period :: proc(device,preferred:u32)->bool {
    wanted:=preferred
    if wanted==0 {
        buf:[32]u8
        n,ok:=strconv.parse_int(os.get_env(buf[:],"COMPUTER_AUDIO_FRAMES"))
        if !ok || n<=0 || n>int(max(u32)) {return false}
        wanted=u32(n)
    }
    limits:[2]f64
    if !read_property(device,BUFFER_RANGE,&limits) || f64(wanted)<limits[0] || f64(wanted)>limits[1] {return false}
    prior,actual:u32
    if period_lease.users>0 {
        if period_lease.device!=device {return false}
        period_lease.users+=1
        return true
    }
    if !read_property(device,BUFFER_FRAMES,&prior) || prior==0 || prior==wanted ||
       !set_period(device,wanted) {return false}
    if !read_property(device,BUFFER_FRAMES,&actual) {
        set_period(device,prior)
        return false
    }
    period_lease={device,prior,actual,1}
    fmt.eprintln("Core Audio frames",prior,"->",actual)
    return true
}

@(private)
release_period :: proc() {
    period_lease.users-=1
    if period_lease.users!=0 {return}
    l:=period_lease
    period_lease={}
    current:u32
    if read_property(l.device,BUFFER_FRAMES,&current) && current==l.actual {
        if !set_period(l.device,l.prior) || !read_property(l.device,BUFFER_FRAMES,&current) || current!=l.prior {
            fmt.eprintln("Core Audio could not restore",l.prior,"frames")
        } else {fmt.eprintln("Core Audio restored",current,"frames")}
    }
}

// sys/audio is local to the desktop. Read back the actual device period
// and its supported range, never the resampled mixer's callback length.
device_settings :: proc(p:^Playback,wanted:u32) -> [6]u32 {
    out:=p.output
    if out==nil || out.unit.handle==nil {return {}}
    device:=out.unit.device
    current:u32
    rate:f64
    limits:[2]f64
    if !read_property(device,BUFFER_FRAMES,&current) ||
       !read_property(device,BUFFER_RANGE,&limits) ||
       !read_property(device,NOMINAL_RATE,&rate) || rate<=0 {return {}}
    lo,hi:=u32(math.ceil(limits[0])),u32(limits[1])
    original:=current
    if out.unit.requested {original=period_lease.prior}
    // A shared lease cannot be moved out from under a second mixer.
    if period_lease.users>u32(out.unit.requested) {lo,hi=current,current}
    if wanted!=max(u32) && wanted!=current && wanted>=lo && wanted<=hi && wanted>0 {
        mixer,probe:=out.mixer,out.probe
        // Only replace the sink. Join its producer before another one
        // touches the same graph. Preserve the muted probe across a swap.
        audio_close(out)
        p.output=open_unit(mixer,probe,wanted,p.device)
        if p.output==nil || !read_property(device,BUFFER_FRAMES,&current) || current!=wanted {
            if p.output!=nil {audio_close(p.output)}
            p.output=open_unit(mixer,probe,p.period,p.device)
            if p.output==nil {p.failed=true}
        } else {
            p.period=wanted
        }
        return device_settings(p,max(u32))
    }
    return {current,u32(rate+0.5),lo,hi,original,u32(intrinsics.atomic_load(&out.underruns))}
}

@(private)
output_period :: proc(device:u32)->int {
    frames:u32
    rate:f64
    if !read_property(device,BUFFER_FRAMES,&frames) ||
       !read_property(device,NOMINAL_RATE,&rate) ||
       frames==0 || rate<=0 {return 0}
    return int(math.ceil(f64(frames)*audio.RATE/rate))
}

@(private)
unit_fill :: proc "c"(user:rawptr,flags:^au.UnitRenderActionFlags,stamp:^au.TimeStamp,bus,frames:u32,data:^au.BufferList)->i32 {
    context=runtime.default_context()
    out:=(^Output)(user)
    if data==nil || data.mNumberBuffers!=1 || data.mBuffers[0].mData==nil ||
       data.mBuffers[0].mDataByteSize<frames*8 {
        intrinsics.atomic_store(&out.failed,true)
        return -50
    }
    dst:=(cast([^]f32)data.mBuffers[0].mData)[:2*int(frames)]
    // A route change can replace the device period. Re-negotiate on
    // the control thread, allowing for the converter's fractional tail.
    if intrinsics.atomic_load(&out.ring.ready) && abs(int(frames)-out.ring.device_frames)>1 {
        intrinsics.atomic_store(&out.failed,true)
    }
    drain_device(out,dst,int(frames))
    return 0
}

@(private)
open_unit :: proc(mixer:^audio.Mixer,probe:^Clock_Probe,period,choice:u32)->^Output {
    buf:[64]u8
    if os.get_env(buf[:],"SDL_AUDIO_DRIVER")!="" {return nil}
    device:=choice
    if choice==0 && !read_property(1,DEFAULT_OUTPUT,&device) {return nil}
    // HALOutput binds only this unit. Never set the system default device.
    desc:=au.ComponentDescription{au.kUnitType_Output,au.kUnitSubType_HALOutput,au.kUnitManufacturer_Apple,0,0}
    component:=au.ComponentFindNext(nil,&desc)
    handle:au.Unit
    if component==nil || au.ComponentInstanceNew(component,&handle)!=0 {return nil}
    if au.UnitSetProperty(handle,au.kOutputUnitProperty_CurrentDevice,au.kUnitScope_Global,0,&device,size_of(device))!=0 {
        au.ComponentInstanceDispose(handle)
        return nil
    }
    requested:=request_period(device,period)
    frames:=output_period(device)
    if frames==0 {
        au.ComponentInstanceDispose(handle)
        if requested {release_period()}
        return nil
    }
    out:=new(Output)
    out.unit.device=device
    out.unit.requested=requested
    out.unit.handle=handle
    out.mixer=mixer
    out.probe=probe
    format:=au.StreamBasicDescription{
        audio.RATE,au.FormatID(au.kFormatLinearPCM),au.FormatFlagsPreset(au.kFormatFlagIsFloat|au.kFormatFlagIsPacked),
        8,1,8,2,32,0,
    }
    callback:=au.AURenderCallbackStruct{unit_fill,out}
    if au.UnitSetProperty(handle,au.kUnitProperty_StreamFormat,au.kUnitScope_Input,0,&format,size_of(format))!=0 ||
       au.UnitSetProperty(handle,au.kUnitProperty_SetRenderCallback,au.kUnitScope_Input,0,&callback,size_of(callback))!=0 ||
       au.UnitInitialize(handle)!=0 {
        au.ComponentInstanceDispose(handle)
        if requested {release_period()}
        free(out)
        return nil
    }
    intrinsics.atomic_store(&mixer.device_frames,frames)
    audio.start_ring(&out.ring,mixer,frames)
    if au.OutputUnitStart(handle)!=0 {
        close_unit(out)
        release_output(out)
        return nil
    }
    return out
}

@(private)
close_unit :: proc(out:^Output) {
    handle:=out.unit.handle
    au.OutputUnitStop(handle)
    au.UnitUninitialize(handle)
    au.ComponentInstanceDispose(handle)
    if out.unit.requested {release_period()}
}

@(private)
output_available :: proc(device:u32)->bool {
    alive,bytes:u32
    streams:=[3]u32{0x73746d23,0x6f757470,0} // stm# on the output scope
    return read_property(device,0x6c69766e,&alive) && alive!=0 &&
           AudioObjectGetPropertyDataSize(device,&streams,0,nil,&bytes)==0 && bytes>=size_of(u32)
}

// Names are display text only. The host resolves live device IDs again on
// selection, so an unplug cannot redirect a click to the next row.
output_devices :: proc(data:^[dynamic]u8) {
    address:=[3]u32{0x64657623,GLOBAL,0} // dev#
    bytes:u32
    if AudioObjectGetPropertyDataSize(1,&address,0,nil,&bytes)!=0 || bytes==0 {return}
    ids:=make([]u32,bytes/4)
    defer delete(ids)
    if AudioObjectGetPropertyData(1,&address,0,nil,&bytes,raw_data(ids))!=0 {return}
    for id in ids[:bytes/4] {
        if !output_available(id) {continue}
        name:cf.StringRef
        if read_property(id,0x6c6e616d,&name) && name!=nil {
            device_label(data,1,id,name)
        }
    }
}

// Consume the retained Core Foundation name. The record uses the same
// little-endian words as the device header followed by unpadded UTF-8.
device_label :: proc(data:^[dynamic]u8,kind,id:u32,name:cf.StringRef) {
    defer cf.Release(name)
    label,ok:=cf.StringCopyToOdinString(name)
    if !ok {return}
    defer delete(label)
    head:=[3]u32{kind,id,u32(len(label))}
    append(data,..mem.slice_to_bytes(head[:]))
    append(data,..transmute([]u8)label)
}

// Core Audio object IDs last only as long as a connection.
output_uid :: proc(device:u32)->string {
    uid:cf.StringRef
    if device==0 || !read_property(device,0x75696420,&uid) || uid==nil {return ""}
    defer cf.Release(uid)
    name,_:=cf.StringCopyToOdinString(uid)
    return name
}

resolve_output :: proc(uid:string)->u32 {
    if uid=="" {return 0}
    key:=cf.StringCreateWithBytes(nil,raw_data(uid),cf.Index(len(uid)),cf.StringEncoding(cf.StringBuiltInEncodings.UTF8),false)
    if key==nil {return 0}
    defer cf.Release(key)
    addr:=[3]u32{0x75696464,GLOBAL,0} // uidd
    id:u32
    size:=u32(size_of(id))
    if AudioObjectGetPropertyData(1,&addr,size_of(key),&key,&size,&id)==0 && id!=0 && output_available(id) {return id}
    return 0
}

select_output :: proc(p:^Playback,id:u32)->bool {
    old:=p.output
    if old==nil || old.unit.handle==nil {return false}
    target:=id
    if id==0 && !read_property(1,DEFAULT_OUTPUT,&target) {return false}
    if !output_available(target) {return false}
    if old.unit.device==target {
        p.device=id
        return true
    }
    mixer,probe:=old.mixer,old.probe
    audio_close(old)
    p.output=open_unit(mixer,probe,p.period,id)
    if p.output!=nil {
        p.device=id
        return true
    }
    p.output=open_unit(mixer,probe,p.period,p.device)
    if p.output==nil {p.failed=true}
    return false
}

@(private)
refresh_route :: proc(p:^Playback) {
    current:=p.output.unit.device
    if p.preferred_uid!="" {
        desired:=resolve_output(p.preferred_uid)
        if desired!=p.device {
            p.device=desired
            intrinsics.atomic_store(&p.output.failed,true)
            return
        }
    }
    if p.device!=0 && !output_available(current) {p.device=0}
    if p.device==0 {
        preferred:u32
        if !read_property(1,DEFAULT_OUTPUT,&preferred) || preferred!=current {
            intrinsics.atomic_store(&p.output.failed,true)
        }
    }
}
