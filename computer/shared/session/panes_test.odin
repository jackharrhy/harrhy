#+build !freestanding
package stitch_session

import "core:testing"
import "../../sdk/odin/pins"

@(test)
ordinary_local_windows_feed_images_without_retyping_special_outputs :: proc(t:^testing.T) {
    testing.expect(t,pins.desktop_flags(0,"")==pins.IMAGE_OUT)
    testing.expect(t,pins.desktop_flags(0,"probe:bench")==0)
    for f in ([]u32{pins.MATERIAL_OUT,pins.MASK_OUT,pins.AUDIO_OUT,pins.AUDIO_SINK,pins.BENTO_OUT}) {
        testing.expect(t,pins.desktop_flags(f,"")==f)
    }
}

@(test)
socket_requires_current_local_lease :: proc(t: ^testing.T) {
    slots := []Slot{{state=LIVE, handle=0x10001, epoch=9}}
    bind := Request{op=11, handle=slots[0].handle, args={9, 2, 0}}
    testing.expect(t, control(&slots, bind).effect == .Socket)
    slots[0].epoch += 1
    testing.expect(t, control(&slots, bind).effect == .Ignore)
    bind.args[0] = slots[0].epoch
    slots[0].handle += 1 << 16
    testing.expect(t, control(&slots, bind).effect == .Ignore)
    bind.handle = slots[0].handle
    slots[0].secret = true
    testing.expect(t, control(&slots, bind).effect == .Ignore)
    slots[0].secret = false
    slots[0].flags = 1 << 8
    testing.expect(t, control(&slots, bind).effect == .Ignore)
    slots[0].flags = 0
    slots[0].state = DORMANT
    testing.expect(t, control(&slots, bind).effect == .Ignore)
}

@(test)
repatch_validates_before_replacing :: proc(t:^testing.T) {
    slots:=[3]Slot{
        {epoch=1,state=LIVE,pins=pins.IMAGE_OUT,inputs="audio:signal"},
        {epoch=2,state=LIVE,pins=pins.AUDIO_OUT,inputs="image:layer"},
        {epoch=3,state=LIVE,pins=pins.IMAGE_OUT,inputs=""},
    }
    buffer:[2]Wire
    table:=Table{items=buffer[:]}
    image:=Change{.Connect,0,pins.IMAGE,1,pins.IMAGE+1,-1}
    testing.expect(t,change_slice(slots[:],&table,image).changed)
    accepted:=buffer[0]
    feedback:=Change{.Connect,1,pins.AUDIO,0,pins.SPEAKER,-1}
    testing.expect(t,!change_slice(slots[:],&table,feedback).changed)
    other:=image
    other.src=2
    slots[2].secret=true
    testing.expect(t,!change_slice(slots[:],&table,other).changed)
    testing.expect(t,table.count==1 && buffer[0]==accepted)
    slots[2].secret=false
    testing.expect(t,change_slice(slots[:],&table,other).changed)
    image.op=.Disconnect
    testing.expect(t,!change_slice(slots[:],&table,image).changed)
    testing.expect(t,table.count==1 && buffer[0].src_port==2)
    slots[2].epoch+=1
    testing.expect(t,change_slice(slots[:],&table,{op=.Prune}).changed && table.count==0)
}
