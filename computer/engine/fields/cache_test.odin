package fields

import "core:strings"
import "core:testing"
import "../../sdk/odin/pins"

@(test)
hybrid_stock :: proc(t: ^testing.T) {
    context.allocator = context.temp_allocator
    body := receiver_stock()
    plan := stock_plan()
    testing.expect(t, plan[0].mix[1] == [4]f32{1, 0.5, 0.25, 0.125})
    testing.expect(t, plan[0].mix[0] == [4]f32{1, 0, 0, 0})
    kernel := bake_source(#load("../finish_cache.image.bento", string))
    testing.expect(t, strings.contains(kernel, "std::dot(values,"))
    testing.expect(t, strings.contains(body, "band0.y * 1.875000000"))
    testing.expect(t, strings.contains(body, "band1.z"))
    testing.expect(t, strings.contains(body, "latticeNoise(tex,extent,table,"))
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
    testing.expect(t, supported && strings.contains(other, "scaledGrain(tex,extent,uv*31.750000000"))
    for op in ([?]pins.Op{.Footprint, .Contact, .Edge, .Coverage}) {
        rows[7] = {u32(op),0,0,0,0}
        mask_expr, dynamic_ok := expression(rows[:], "applied0", false, true)
        testing.expect(t, dynamic_ok && strings.contains(mask_expr, "grainNoise("))
        testing.expect(t, !strings.contains(mask_expr, "scaledGrain(") && !strings.contains(mask_expr, "cachedBands("))
    }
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
