// Replay the packaged Workshop cutter without a renderer, device or document mount.
package main

import "core:fmt"
import "core:mem"
import "core:os"
import "core:time"
import cfg "direct:cart/config"
import "engine:archive"
import "engine:csg"
import sim "engine:runtime"

load :: proc(path: string) {
    cfg.bind_cuts(&sim.cutters, &sim.cut_brushes)
    assert(cfg.CUT_COUNT == 1 && sim.cutters.items[0].id == 203)
    src, err := os.read_entire_file(path, context.allocator)
    assert(err == nil)
    defer delete(src)
    assert(len(src) <= len(sim.packaged))
    copy(sim.packaged[:], src)
    n := archive.unpack(sim.packaged[:], u32(len(src)), sim.upload[:])
    assert(n > 0)
    bank := sim.Room_Bank{grades = len(cfg.grades), print_limit = max(u32), max_draws = cfg.FRAME_INSTANCES, faces = sim.local_faces[:]}
    sim.max_batch = cfg.FRAME_INSTANCES
    image: sim.Room_Image
    assert(sim.decode_room(&image, sim.packaged[:n], &bank))
    assert(sim.room_arena(false, 0))
    sim.live_room = {lighting = image.lighting, meshes = image.meshes, dirty = sim.pool.views[1].dirty[:image.slots]}
    sim.max_draws = cfg.FRAME_INSTANCES
    sim.faces = raw_data(bank.faces)
    sim.face_count = image.faces
    sim.place_faces(sim.faces, &image.contacts, 0, image.faces, {}, false)
    assert(sim.enter_cuts())
}

depth :: proc(x: f32) -> f32 {
    scene := sim.Scene{faces = sim.faces, count = sim.face_count}
    hit: sim.Hit
    assert(sim.trace(&scene, {x, 1.2, -0.7}, {0, -1, 0}, &hit))
    return hit.p.y
}

digest :: proc() -> u64 {
    h := u64(14695981039346656037)
    for &m in sim.live_room.meshes {
        for b in m.packet[:m.n] { h = (h ~ u64(b))*1099511628211 }
    }
    for b in mem.slice_to_bytes(sim.faces[:sim.face_count]) { h = (h ~ u64(b))*1099511628211 }
    for b in mem.slice_to_bytes(sim.live_room.lighting) { h = (h ~ u64(b))*1099511628211 }
    return h
}

TEST_BENCH :: 0

check :: proc() {
    c := &sim.cutters
    // Resource bindings are assigned by the renderer after the baked mesh
    // snapshot. A live cut must not replace unrelated bindings with stale IDs.
    bench := &sim.live_room.meshes[sim.cut_brushes[TEST_BENCH].mesh]
    assert(sim.mapped(bench))
    id := sim.word_at(bench.packet)
    neighbor := &sim.live_room.meshes[sim.cut_brushes[1].mesh]
    neighbor.rad_id = 123
    lamps:=[3]sim.Shadow_Lamp{
        {kind=2, pos={0,2,0}, reach=6, detail={rect={0,0,128}}},
        {kind=2, pos={80,2,0}, reach=2},
        {kind=3},
    }
    sim.shadow_atlas={ready=true, revision=sim.session.revision, lamps=lamps[:], count=len(lamps)}
    defer sim.shadow_atlas={}
    a := digest()
    assert(abs(depth(0) - 0.6) < 1e-5 && abs(depth(0.75) - 0.88) < 1e-5)
    fmt.eprintln("start", a, depth(0), depth(0.75), sim.face_count, c.revision, c.compiled)
    assert(sim.place_cut(0, {0.75, 0, 0}, true))
    assert(lamps[0].base.dirty && lamps[0].detail.dirty && lamps[2].base.dirty)
    assert(!lamps[1].base.dirty && sim.shadow_atlas.revision==sim.session.revision)
    lamps[0].base.dirty=false
    b := digest()
    assert(a != b && c.compiled == 1)
    assert(sim.word_at(bench.packet) == id && !sim.mapped(bench))
    assert(neighbor.rad_id == 123 && sim.rad_pending && sim.rad_geometry)
    assert(abs(depth(0) - 0.88) < 1e-5 && abs(depth(0.75) - 0.6) < 1e-5)
    fmt.eprintln("moved", b, depth(0), depth(0.75), sim.face_count, c.revision, c.compiled)
    sim.undo_cut(false)
    assert(lamps[0].base.dirty && !lamps[1].base.dirty)
    assert(digest() == a && c.hits == 1 && sim.mapped(bench))
    sim.undo_cut(true)
    assert(digest() == b && c.hits == 2)
    sim.rad_pending, sim.rad_geometry = false, false
    work := sim.retained.workspace
    sim.retained.workspace = work[:8]
    lamps[0].base.dirty=false
    assert(!sim.place_cut(0, {0.25, 0, 0}, true))
    assert(digest() == b && c.revision == 4 && c.cursor == 1 && c.positions[0].x == 0.75)
    assert(!lamps[0].base.dirty)
    assert(!sim.rad_pending && !sim.rad_geometry && neighbor.rad_id == 123)
    sim.retained.workspace = work
    assert(sim.place_cut(0, {}, true) && digest() == a)
    assert(sim.place_cut(0, {0.75, 0, 0}, true) && digest() == b)
    fmt.eprintln("undo, redo, rejected short bank, restoration passed")
}

count :: proc(words: []f64) -> (n: int) {
    for rest := words; len(rest) > 0; {
        csg.next(&rest)
        n += 1
    }
    return
}

main :: proc() {
    assert(len(os.args) == 2)
    load(os.args[1])
    check_image_panel()
    check_shadow_layout()
    check()
    c := &sim.cutters
    scratch := new(sim.Cut_Bank)
    defer free(scratch)
    fmt.println("step,action,publish_ns,rebuilds,hits,dirty,inputs,cuts,outputs,shift_bytes,packet_bytes,contact_bytes,compile_ns,smooth_ns,emit_ns,reindex_ns,digest")
    for step in -32..<1024 {
        for &d in sim.live_room.dirty { d = 0 }
        compiled, hits := c.compiled, c.hits
        // Fresh 1/128 m gestures alternate with history navigation. Avoid crossing
        // the origin because the zero offset deliberately restores the baked mesh.
        x := (f32((step+32)%287) - 143.5)/128
        mode := "move"
        start := time.tick_now()
        switch step % 8 {
        case 6: mode = "undo"; sim.undo_cut(false)
        case 7: mode = "redo"; sim.undo_cut(true)
        case: assert(sim.place_cut(0, {x, 0, 0}, true))
        }
        total := time.tick_since(start)
        if step < 0 { continue }
        dirty := 0
        for d in sim.live_room.dirty { dirty += int(d != 0) }
        assert(dirty == 1)
        m := sim.retained
        part := &m.banks[m.live].parts[TEST_BENCH]
        assert(part.active && len(part.contacts) > 0)
        compile, smooth, emit: time.Duration
        inputs, cuts, outputs, shifted := 0, 0, 0, 0
        if mode == "move" {
            assert(c.compiled == compiled+1)
            // Isolate phase timings by repeating the just-published work using
            // the same inputs. Never charge instrumentation to the actual edit.
            brush := &sim.cut_brushes[TEST_BENCH]
            work := m.workspace
            inputs, cuts, shifted = count(brush.cells), count(m.shifted[:]), size_of(m.shifted)
            start = time.tick_now()
            n := csg.compile(brush.cells, m.shifted[:], work)
            compile = time.tick_since(start)
            assert(n > 0)
            outputs = count(work[:n])
            normals := work[len(work)/4:]
            start = time.tick_now()
            k := csg.smooth(work[:n], brush.smooth_limit, normals)
            smooth = time.tick_since(start)
            assert(k >= 0)
            start = time.tick_now()
            result: sim.Cut_Part
            assert(sim.cut_surface(brush, &result, work[:n], normals[:k], scratch.packets[:], scratch.triangles[:]))
            emit = time.tick_since(start)
            assert(mem.compare(part.packet, result.packet) == 0 && mem.compare(part.contacts, result.contacts) == 0)
        } else { assert(c.hits == hits+1) }
        start = time.tick_now()
        sim.index_room_contacts()
        reindex := time.tick_since(start)
        fmt.printfln("%d,%s,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d", step, mode, i64(total),
            c.compiled-compiled, c.hits-hits, dirty, inputs, cuts, outputs, shifted, len(part.packet),
            len(part.contacts), i64(compile), i64(smooth), i64(emit), i64(reindex), digest())
    }
}
