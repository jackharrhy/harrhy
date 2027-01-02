package main

import "../views"
import "core:fmt"
import "core:os"
import le "core:encoding/endian"
import delay "../../../../carts/delay/dsp"
import "../../../../sdk/odin/signal/packet"
import "../../../../core/assets"
import w "../../../../core/wasm"
import wt "../../../../core/wasm/wasmtime"
import r "../../../../shared/resource"
import _ "../../../../hosts/native/odin/services"
import g "../../../../hosts/native/odin/graphics"
import d "../../../../hosts/native/odin/device"
import gpu "vendor:wgpu"

picture :: proc(s: ^w.Session, tx: []byte) {
    recording: g.Recording
    defer g.release(&recording)
    sub: g.Submission
    why := g.committed(&recording, w.arena(s), s.stage, s.directory,
                       s.authority, u32(len(tx)), s.commands, false, nil, s.tick-1, &sub)
    assert(why == "", why)
    assert(len(sub.surface_creates) == 1 && len(sub.surface_uploads) == 1)
    dev: d.Device
    assert(d.open(&dev))
    defer d.close(&dev)
    textures: d.Textures
    defer d.close_textures(&textures)
    assert(d.apply_surfaces(&textures, &dev, &sub))
    enc := gpu.DeviceCreateCommandEncoder(dev.handle)
    assert(enc != nil)
    defer gpu.CommandEncoderRelease(enc)
    image := textures.images[sub.surface_creates[0].handle]
    transfer := d.Resources{pending=d.snapshot(&dev, enc, image)}
    assert(transfer.pending != nil && d.submit(&dev, enc))
    result := d.start_download(&dev, &transfer)
    defer d.release_download(&dev, result)
    pixels: [16]byte
    assert(d.download_ready(&dev, result, true) && d.download_bytes(result, pixels[:]))
    assert(len(tx) == 64 + len(pixels))
    for b, i in pixels {assert(b == tx[64+i])}
    assert(!d.failed(&dev))
}

foreign import cart "footbag.o"
@(default_calling_convention="c")
foreign cart {
    fe_cart_init :: proc(rawptr) -> i32 ---
    fe_cart_destroy :: proc() ---
    probe_select :: proc(u32) -> i32 ---
    fe_cart_tick :: proc(rawptr, [^]byte, u32, [^]byte, u32) -> i32 ---
    cj_track :: proc(w,h,hz,writing: i32) -> rawptr ---
    cj_end_track :: proc(t: rawptr) ---
    cj_encode :: proc(t: rawptr, src, dst: [^]byte, capacity: i32) -> i32 ---
    cj_decode :: proc(t: rawptr, src: [^]byte, n: i32, dst: [^]byte) -> i32 ---
}

video :: proc(tx: []byte) {
    assert(len(tx) == 64+32*32*4)
    enc := cj_track(32,32,30,1)
    dec := cj_track(32,32,30,0)
    assert(enc != nil && dec != nil)
    defer cj_end_track(enc)
    defer cj_end_track(dec)
    compressed, pixels: [32*32*4]byte
    n := cj_encode(enc, &tx[64], &compressed[0], len(compressed))
    assert(n > 0 && cj_decode(dec, &compressed[0], n, &pixels[0]) != 0)
    for b, i in pixels {assert(abs(int(b)-int(tx[64+i])) < 24)}
}

main :: proc() {
    image, err := os.read_entire_file(os.args[2], context.allocator)
    assert(err == nil)
    defer delete(image)
    validator, issue := os.read_entire_file("hosts/web/host_validator.wasm", context.allocator)
    assert(issue == nil)
    defer delete(validator)
    ns: r.Namespace
    defer r.destroy(&ns)
    rights := r.Rights{.Read, .Write, .Observe, .Delegate}
    path :: "/project/notes"
    _, result := r.publish(&ns, 1, path, rights, {})
    assert(result == .Ok)
    root, _ := r.open(&ns, 1, path, rights)
    grant, _ := r.bind(&ns, root, 2, path, rights)
    _, other := r.bind(&ns, root, 3, path, rights - {.Delegate})
    ada, _ := r.open(&ns, 2, path, rights)
    _, child := r.bind(&ns, ada, 4, path, {.Read, .Observe})
    assert(other == .Ok && child == .Ok)

    effect: packet.Instance
    kernel := delay.kernel()
    words: [packet.HEADER+4*packet.QUANTUM]u32
    if os.args[1] == "dsp" {
        packet.init(&effect, kernel)
        // Fully wet, minimum delay. Let the mix control finish slewing.
        words[0], words[1] = 256, 100<<16
        for _ in 0..<2 {assert(packet.run(&effect,kernel,words[:],128)==1)}
    }
    defer if os.args[1] == "dsp" {packet.destroy(&effect)}
    project: views.Host
    pool: wt.Modules
    defer wt.clear_modules(&pool)
    rt:=wt.Runtime{modules=&pool}
    assert(os.args[3]=="native" || os.args[3]=="wasmtime")
    sessions: [5]w.Session
    defer for &s in sessions {w.close(&s)}
    offer := w.Offer{width=640, height=480, pages=1024, asset_kib=65536, features=0x3fffff, authority=8}
    for &s, i in sessions {
        if i == 0 {continue}
        s.resources.shared = &ns
        if os.args[1] == "project-views" {s.resources.shared = &project.graph.ns}
        s.resources.scope = r.Scope(i)
        if os.args[3] == "native" {
            s.linked = {init=fe_cart_init, tick=fe_cart_tick, destroy=fe_cart_destroy}
        }
        if why := w.boot(&s, rt, offer, nil, validator, image, assets.digest(image)); why != "" {
            fmt.eprintln("guest boot", why)
            os.exit(1)
        }
        when w.LINK_VALIDATOR {
            if os.args[3]=="wasmtime" {assert(s.guest.vm!=nil)}
            assert(len(s.native.reservation)>0 && s.validator.vm==nil)
        }
    }
    for i: u32 = 0; ; i += 1 {
        if os.args[1] == "project-views" {views.advance(&project, i)}
        actor := probe_select(i)
        if actor < 0 {break}
        if os.args[1] == "revocation" && i == 4 || os.args[1] == "remote-execution" && i == 2 {
            assert(r.revoke(&ns, grant))
        }
        if os.args[1] == "revocation" && i == 7 {
            _, status := r.bind(&ns, root, 2, path, rights)
            assert(status == .Ok)
        }
        s := &sessions[actor]
        s.tick = i
        tx, why := w.step(s, {}, 100_000_000)
        if why != "" {
            fmt.eprintln(os.args[1], os.args[3], i, why)
            os.exit(1)
        }
        if os.args[1] == "graphics" {
            // A complete create followed by a truncated upload must leave
            // the handle free for the next submission on a fresh receiver.
            receiver := &sessions[4]
            assert(receiver != s && len(tx) == 80)
            _, fault := w.accept_tx(receiver, receiver.tick, tx[:len(tx)-16])
            assert(fault != "" && receiver.commands == 0)
            _, retry := w.accept_tx(receiver, receiver.tick, tx)
            assert(retry == "" && receiver.commands == 2, retry)
            picture(s, tx)
        }
        if os.args[1] == "media" {video(tx)}
        if os.args[1] == "dsp" {
            assert(len(tx) == 1056)
            for j in 0..<128 {
                words[packet.HEADER+2*j] = le.unchecked_get_u32le(tx[24+j*8:])
            }
            assert(packet.run(&effect,kernel,words[:],128) == 1)
            for j in 0..<128 {
                assert(words[packet.HEADER+256+2*j] == le.unchecked_get_u32le(tx[28+j*8:]))
            }
        }
        fmt.printf("%d\t%d\t%d\t", i, actor, s.calls-s.calls_left)
        for b in tx {fmt.printf("%02x", b)}
        fmt.println()
    }
}
