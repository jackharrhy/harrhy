// A separate CoreMIDI process behaves like an attachable keyboard. The
// test sends one byte per press and closes stdin to unplug mid-note.
package main

import cf "core:sys/darwin/CoreFoundation"
import "core:fmt"

foreign import midi "system:CoreMIDI.framework"
foreign midi {
    MIDIClientCreate :: proc(name:cf.StringRef,notify,data:rawptr,client:^u32)->i32 ---
    MIDISourceCreate :: proc(client:u32,name:cf.StringRef,source:^u32)->i32 ---
    kMIDIPropertyUniqueID:cf.StringRef
    MIDIObjectGetIntegerProperty :: proc(source:u32,prop:cf.StringRef,id:^u32)->i32 ---
    MIDIObjectSetIntegerProperty :: proc(source:u32,prop:cf.StringRef,id:u32)->i32 ---
    MIDIReceived :: proc(source:u32,list:rawptr)->i32 ---
    MIDIEndpointDispose :: proc(source:u32)->i32 ---
    MIDIClientDispose :: proc(client:u32)->i32 ---
}
foreign import libc "system:c"
foreign libc {getchar :: proc()->i32 ---}

main :: proc() {
    client,source:u32
    name:=cf.STR("Stitch Test Keys")
    assert(MIDIClientCreate(name,nil,nil,&client)==0)
    defer MIDIClientDispose(client)
    assert(MIDISourceCreate(client,name,&source)==0)
    defer {if source!=0 {MIDIEndpointDispose(source)}}
    uid:u32
    assert(MIDIObjectGetIntegerProperty(source,kMIDIPropertyUniqueID,&uid)==0)
    fmt.println("ready")
    for {
        key:=getchar()
        if key<0 {break}
        if key==0xff {
            assert(MIDIEndpointDispose(source)==0)
            source=0
            continue
        }
        if key==0xfe {
            assert(MIDISourceCreate(client,name,&source)==0)
            assert(MIDIObjectSetIntegerProperty(source,kMIDIPropertyUniqueID,uid)==0)
            continue
        }
        // One packet with timestamp zero (now) and two channel messages.
        packet:=[20]u8{1,0,0,0, 0,0,0,0,0,0,0,0, 6,0, 0xb0,1,0, 0x90,u8(key),90}
        assert(MIDIReceived(source,&packet)==0)
        fmt.println("sent")
    }
}
