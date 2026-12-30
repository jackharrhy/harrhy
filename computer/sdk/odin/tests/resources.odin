package tests

import "core:testing"
import "computer:draw"

@(test)
texture_packets :: proc(t: ^testing.T) {
    storage: [16+2*3*4+1]u8
    for &b in storage { b = 0xaa }
    for extent in ([?][3]u32{{0,2,3},{1,0,2},{1,2,0},{1,2,4},{1,0xffffffff,0xffffffff}}) {
        packet, pixels := draw.texture_packet(storage[:], extent.x, extent.y, extent.z)
        testing.expect(t, packet == nil && pixels == nil)
    }
    short, tail := draw.texture_packet(storage[:39], 1, 2, 3)
    testing.expect(t, short == nil && tail == nil)
    for b in storage { testing.expect_value(t, b, u8(0xaa)) }

    packet, pixels := draw.texture_packet(storage[:], 0x12345678, 2, 3)
    testing.expect_value(t, len(packet), 40)
    testing.expect_value(t, len(pixels), 24)
    expected := [16]u8{0x78,0x56,0x34,0x12, 2,0,0,0, 3,0,0,0, 0,0,0,0}
    for b,i in expected { testing.expect_value(t,packet[i],b) }
    pixels[0], pixels[23] = 3, 7
    testing.expect(t, packet[16] == 3 && packet[39] == 7 && storage[40] == 0xaa)
}
@(test)
target_packets :: proc(t: ^testing.T) {
    packet, ok := draw.target_packet(7,256,12,.Clear,0x80ff8040)
    testing.expect(t, ok)
    expected := [20]u8{7,0,0,0, 0,1,0,0, 12,0,0,0, 0,0,0,0, 64,128,255,128}
    for v,i in expected { testing.expect_value(t,packet[i],v) }
    pane, valid := draw.target_packet(0,0,0,.Load)
    testing.expect(t, valid && pane[12] == 1)
    _, bad_pane := draw.target_packet(0,1,1,.Clear)
    _, bad_size := draw.target_packet(1,8,0,.Clear)
    _, bad_load := draw.target_packet(1,8,8,.Load,1)
    testing.expect(t, !bad_pane && !bad_size && !bad_load)
}

@(test)
depth_comparison :: proc(t: ^testing.T) {
    hard := draw.comparison(.Less_Equal)
    soft := draw.comparison(.Greater, linear = true, address = {.Repeat_U, .Mirror_V})
    bad := draw.comparison(.Always, address = {.Repeat_W})
    testing.expect_value(t, transmute(u16)hard, u16(0x303))
    testing.expect_value(t, transmute(u16)soft, u16(0x39c))
    testing.expect(t, transmute(u16)bad >= 1024)
}

@(test)
resident_screen_damage :: proc(t: ^testing.T) {
    old, now: [24]u8
    first,end := draw.changed_rows(nil,now[:],4)
    testing.expect(t, first == 0 && end == 6)
    first,end = draw.changed_rows(old[:],now[:],4)
    testing.expect(t, first == end)
    now[7],now[16] = 2,3
    first,end = draw.changed_rows(old[:],now[:],4)
    testing.expect(t, first == 1 && end == 5)
    space: [40]byte
    packet, dst := draw.texture_rows_packet(space[:],7,1,6,u32(first),u32(end-first))
    testing.expect(t, len(packet)==32 && len(dst)==16 && packet[12]==1 && packet[14]==6)
    copy(dst,now[4:20])
    copy(old[4:20],dst)
    testing.expect(t,old==now)
    now[0],now[23] = 5,8
    first,end = draw.changed_rows(old[:],now[:],4)
    testing.expect(t,first==0 && end==6)
    for region in ([?][3]u32{{6,0,0},{6,5,2},{6,6,1},{65536,0,1},{32768,0,1}}) {
        p,rows := draw.texture_rows_packet(space[:],7,1,region.x,region.y,region.z)
        testing.expect(t,p==nil && rows==nil)
    }
}
