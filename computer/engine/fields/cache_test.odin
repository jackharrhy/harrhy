package fields

import "core:strings"
import "core:testing"
import "../../sdk/odin/pins"

@(test)
hybrid_stock :: proc(t: ^testing.T) {
    context.allocator = context.temp_allocator
    body := receiver_stock()
    testing.expect(t, strings.contains(body, "let v2 = band0.x;"))
    testing.expect(t, strings.contains(body, "let v31 = band1.z;"))
    testing.expect(t, strings.contains(body, "let v50 = grainNoise(v49);"))
    testing.expect(t, strings.contains(body, "features."))
    testing.expect(t, strings.contains(body, "stroke."))
}

@(test)
hybrid_applied_and_live :: proc(t: ^testing.T) {
    context.allocator = context.temp_allocator
    rows := [?]Row{
        {pins.FIELD_TAG,8,1,0,0},
        {u32(pins.Op.Surface),2,0,0,190},
        {u32(pins.Op.Tint),3,4,0,0},
        {u32(pins.Op.Colour),0,0,0,0xff487eb6},
        {u32(pins.Op.Grain),5,0,0,0},
        {u32(pins.Op.Scale),6,7,0,0},
        {u32(pins.Op.UV),0,0,0,0},
        {u32(pins.Op.Number),0,0,0,transmute(u32)f32(32)},
    }
    saved, ok := expression(rows[:], "applied0", false, true)
    testing.expect(t, ok && strings.contains(saved, "band1.x"))
    live, valid := expression(rows[:], "evaluate0")
    testing.expect(t, valid && strings.contains(live, "grainNoise(") && !strings.contains(live, "cachedBands"))
    code, err := compile(.Receiver, {rows[:],nil}, []Graph{rows[:]})
    testing.expect(t, len(code)>0 && err=="", err)
    rows[7][4] = transmute(u32)f32(31.75)
    other, supported := expression(rows[:], "applied0", false, true)
    testing.expect(t, supported && strings.contains(other, "grainNoise(") && !strings.contains(other, "cachedBands"))
}

@(test)
hybrid_shared_scale :: proc(t: ^testing.T) {
    context.allocator = context.temp_allocator
    rows := [?]Row{
        {pins.FIELD_TAG,10,1,0,0},
        {u32(pins.Op.Surface),2,0,0,190},
        {u32(pins.Op.Tint),3,8,0,0},
        {u32(pins.Op.Colour),0,0,0,0xff487eb6},
        {u32(pins.Op.Grain),5,0,0,0},
        {u32(pins.Op.Scale),6,7,0,0},
        {u32(pins.Op.UV),0,0,0,0},
        {u32(pins.Op.Number),0,0,0,transmute(u32)f32(32)},
        {u32(pins.Op.Add),4,9,0,0},
        {u32(pins.Op.X),5,0,0,0},
    }
    for _ in 0..<2 {
        code, ok := expression(rows[:], "applied0", false, true)
        testing.expect(t, ok && strings.count(code, "cachedBands(") == 1)
        testing.expect(t, strings.contains(code, "band1.x") && !strings.contains(code, "grainNoise("))
        rows[8][1],rows[8][2] = rows[8][2],rows[8][1]
    }
}
