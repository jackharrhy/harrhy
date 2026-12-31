// One writer owns the transfer phase. A tick may commit resources and a
// board event before the full scene fits. Publish the view only when ready.
package simulation

import cfg "direct:cart/config"

import "computer:draw"
import "engine:archive"
import fe "computer:posix"

Transfer :: enum { Ready, Upload_Only }

Transfers :: struct {
    host: fe.Host,
    ring: draw.Ring,
    panel, events, before_upload: u32,
}

// Both a command slot and the complete aligned board event must survive
// every upload. The FE writer owns the envelope, padding and decoder limits.
upload_space :: proc(u: ^Transfers) -> []u8 {
    packet, sent := draw.tail(u.ring)
    if sent+u.events >= assets.commands || u.panel >= u32(len(packet)) { return nil }
    return packet[:len(packet)-int(u.panel)]
}

send_image :: proc(u: ^Transfers, packet: []u8) -> bool {
    if draw.submit(u.ring,.Texture,packet) != .None { return false }
    return true
}

// An empty partial tick would retry the same impossible packet forever.
wait_for_space :: proc(r: draw.Ring) -> (Transfer, fe.Error) {
    _, sent := draw.tail(r)
    return .Upload_Only, sent == 0 ? .Overflow : .None
}

upload_bytes :: proc(m: ^Mesh) -> u32 { return m.n+36*m.clip.extra+4*m.clip.indices }

upload_mesh :: proc(u: ^Transfers, v: ^Room_View, m: ^Mesh, i: int, dst: []u8) -> fe.Error {
    packet := dst[:upload_bytes(m)]
    if m.owner>>16 == COPPER {
        copper_write(raw_data(packet),m,actor_at(v.actors[(m.owner&65535)-2]))
    } else if m.sweep != 0 && m.field != 0 {
        if !drape_mesh(m,&v.land[m.field-1],v.palette,raw_data(packet)) { return .Invalid }
    } else if m.sweep != 0 {
        sweep_write(raw_data(packet),m.packet,m.sweep,v.palette)
    } else if m.field != 0 {
        strip_write(raw_data(packet),archive.mesh_id(i+1),&v.land[m.field-1],
                    word_at(m.packet,4),word_at(m.packet,8),m.layer_scale != 0,v.palette,m.clip,v.land)
    } else {
        packet = m.packet[:m.n]
    }
    err := draw.submit(u.ring,.Mesh,packet)
    if err == .None { v.dirty[i], m.updates = 0, {} }
    return err
}

// Expand the single-channel baked mask once for hardware linear filtering.
// A partial upload must finish before a draw can address the new UVs.
upload_model_wear :: proc(u: ^Transfers, v: ^Room_View) -> bool {
    id := resource(.Model_Wear)
    if v.wear_sent==0 && assets.model_wear_live {
        if len(upload_space(u))<16 || draw.release_image(u.ring,id)!=.None { return false }
        assets.model_wear_live=false
    }
    if len(v.wear)==0 { return true }
    w := v.wear_width
    h := u32(len(v.wear))/w
    staging := resource(.Model_Wear,1)
    if v.wear_sent<h {
        space := upload_space(u)
        _,sent := draw.tail(u.ring)
        if len(space)<=512 || sent+u.events+4>assets.commands { return false }
        rows := min(h-v.wear_sent,u32(min(len(space)-512,cfg.TEXTURE_PACKET_BYTES))/(4*w))
        if rows==0 { return false }
        if !assets.model_wear_live {
            if draw.attachment_slice(u.ring,{id,w,h,.RGBA8,1},.Array,1,0,level=0,batches=0,load=.Clear)!=.None { return false }
            assets.model_wear_live=true
        }
        packet,pixels := draw.texture_packet(upload_space(u),staging,w,rows)
        if pixels==nil { return false }
        for code,i in v.wear[v.wear_sent*w:][:rows*w] {
            k := i*4
            pixels[k],pixels[k+1],pixels[k+2],pixels[k+3]=255,255,255,255
            if code>=64 { pixels[k+int(code>>6)-1]=(code & 63)*4 }
        }
        if !send_image(u,packet) { return false }
        if draw.copy_box(u.ring,{staging,0,0,0},{id,v.wear_sent<<16,0,0},{w,rows,1,0,0})!=.None { return false }
        // The copy retains its source through the end of this transaction.
        assets.wear_staging=true
        v.wear_sent+=rows
    }
    return v.wear_sent==h
}

// Packed print curves follow the vertices. Release removed slots directly.
upload_prints :: proc(u: ^Transfers, v: ^Room_View) -> bool {
    for assets.prints > v.prints {
        if len(upload_space(u)) < 16 { return false }
        if draw.release_texture(u.ring, resource(.Print,assets.prints-1)) != .None { return false }
        assets.prints -= 1
    }
    for &m in v.meshes {
        if sheet_texture(m.tex) || m.image_dirty == 0 { continue }
        rows := m.image_bytes / (4*cfg.PRINT_WIDTH)
        packet, pixels := draw.texture_packet(upload_space(u),m.tex,cfg.PRINT_WIDTH,rows)
        if pixels == nil { return false }
        copy(pixels,m.packet[m.n:m.n+m.image_bytes])
        if !send_image(u,packet) { return false }
        assets.prints = max(assets.prints,image_index(m.tex)+1)
        m.image_dirty = 0
    }
    return true
}

// Preflight every range before the first write. Each additional envelope
// may also consume 256 bytes of decoded space in the same FE budget.
upload_ranges :: proc(u: ^Transfers, v: ^Room_View, m: ^Mesh, commands: u32) -> (bool, fe.Error) {
    runs := vertex_runs[m.updates.start:m.updates.end]
    n := u32(len(runs))
    if n == 0 { return false,.None }
    space,sent := draw.tail(u.ring)
    if sent+n+commands > assets.commands { return false,.None }
    needed := (n-1)*256
    for s in runs {
        needed += (24+36*(s.end-s.start)+15) &~ 15
    }
    if needed >= m.n+8 || u64(needed)+u64(u.panel) > u64(len(space))+8 { return false,.None }
    id,nv,ni := word_at(m.packet),word_at(m.packet,4),word_at(m.packet,8)
    field: ^Height_Field
    row := nv
    if m.field != 0 {
        field = &v.land[m.field-1]
        nv,ni = (field.nx+1)*(ni+1), 6*field.nx*ni
    }
    for s in runs {
        data: []u8
        if field == nil {
            data = m.packet[12+36*s.start:12+36*s.end]
        } else {
            dst,_ := draw.tail(u.ring)
            data = dst[16:16+36*(s.end-s.start)]
            writer := Ground_Mesh{vertices=raw_data(data),palette=v.palette[4:]}
            w := field.nx+1
            for i in s.start..<s.end {
                strip_vertex(v.land,&writer,field,i%w,row+i/w,m.layer_scale != 0)
            }
        }
        err := draw.mesh_vertices(u.ring,id,nv,ni,s.start,data)
        if err != .None { return true,err }
    }
    return true,.None
}

// Round-robin replacement of retained meshes keeps a busy producer from
// starving later ones. Never defer the view for an in-progress cut.
next_replacement: int

// Keep each mesh ID stable and fill gaps between large packets with small
// meshes. A relay can change during a transfer. Relight on the draw tick.
view_reserve :: proc(u: ^Transfers, v: ^Room_View, elapsed, staging: u32) -> (u64,u32) {
    // View and UI (4), portals (2), board and audio (2), overlays (8).
    // Each batch can require both a 48-byte GPU_RUN and an 80-byte draw.
    commands := u32(len(v.meshes))*2+15+u.events
    // Single instances, extra rows, dynamic geometry, view work, PCM.
    remaining := u64(u32(len(v.meshes)))*128 + u64(v.instance_bytes) + u64(staging) +
                 u64(u.panel) + draw.PROJECTION_BYTES+32

    if drawer.open || (in_document() && (session.editing || picker.id!=0 || brush_tool.mode!=0)) {
        remaining += u64(engine_ui_bytes())
    }
    // The cached light pass and camera are separate transactions. Both
    // fit the same mesh/instance envelope. Reserve their argument blocks,
    // target and weather dispatch once, even during a room transition.
    commands += 64
    remaining += 320 * 1024 + 16*u64(len(v.meshes))
    for &m in v.meshes {
        if m.deltas != 0 {
            remaining += (u64(m.n)+8+15) &~ 15
            commands += 1
        }
    }
    cables,count := patch_reserve(v.actors)
    return remaining+cables,commands+count
}

// Use the actual tail after the view. A worst-case view can exceed the
// entire ring even when the visible subset and a replacement fit together.
upload_workpieces :: proc(r: draw.Ring, v: ^Room_View) -> fe.Error {
    first,retry,preview := next_replacement,false,false
    for j in 0..<len(v.meshes) {
        i := (j+first)%len(v.meshes)
        m := &v.meshes[i]
        w := stock_mesh(v,m.owner)
        if w == nil { continue }
        uploaded := &w.uploaded if w.parts == nil else &m.loose_revision
        if uploaded^ == w.revision { continue }
        if w.bank == archive.FACTORY_PART || w.revision == 0 { continue }
        moving := !w.done && w.parts == nil && len(w.solid.nodes) != 0
        space,sent := draw.tail(r)
        if sent >= assets.commands || len(space) == 0 { next_replacement = i; break }
        if !moving || !preview {
            packet,ok := stock_packet(w,m,archive.mesh_id(i+1),space)
            if ok {
                if len(packet) != 0 { draw.submit(r,.Mesh,packet) or_return }
                uploaded^ = w.revision
                preview ||= moving
                continue
            }
        }
        if !retry { next_replacement,retry = i,true }
    }
    return .None
}

upload_geometry :: proc(u: ^Transfers, v: ^Room_View, remaining: u64, commands: u32) -> (Transfer, fe.Error) {
    pending := false
    for i in 0..<len(v.meshes) {
        m := &v.meshes[i]
        if m.owner == PORTAL_MESH || m.n == 0 || m.deltas != 0 || v.dirty[i] == 0 { continue }
        if m.updates.end != 0 {
            sent,status := upload_ranges(u,v,m,commands)
            if status != .None { return .Upload_Only,status }
            if sent {
                v.dirty[i], m.updates = 0, {}
                continue
            }
        }
        space := upload_space(u)
        if w := stock_mesh(v,m.owner); w != nil {
            if w.bank == archive.FACTORY_PART {
                w.uploaded = w.revision
            } else if w.revision != 0 {
                if !changed { v.dirty[i] = 0; continue }
                packet,ok := stock_packet(w,m,archive.mesh_id(i+1),space)
                if !ok { pending = true; continue }
                if len(packet) != 0 {
                    if err := draw.submit(u.ring,.Mesh,packet); err != .None { return .Upload_Only,err }
                }
                if w.parts == nil { w.uploaded = w.revision } else { m.loose_revision = w.revision }
                v.dirty[i] = 0
                continue
            }
        }
        if upload_bytes(m) > u32(len(space)) {
            if graphics_debug && !pending {
                msg: Label
                put(&msg, "GRAPHICS_DEBUG upload pending mesh ")
                number(&msg, u32(i))
                put(&msg, " need ")
                number(&msg, upload_bytes(m))
                put(&msg, " space ")
                number(&msg, u32(len(space)))
                put(&msg, " owner ")
                number(&msg, m.owner)
                put(&msg, " tex ")
                number(&msg, m.tex)
                console_log(text(&msg))
            }
            pending = true
            continue
        }
        err := upload_mesh(u,v,m,i,space)
        if err != .None { return .Upload_Only,err }
    }
    if !upload_model_wear(u,v) || !upload_prints(u,v) || pending { return wait_for_space(u.ring) }
    space, sent := draw.tail(u.ring)
    if sent > u.before_upload && (remaining > u64(len(space))+8 || sent+commands > assets.commands) {
        return .Upload_Only,.None
    }
    return .Ready,.None
}

upload_frame :: proc(h: fe.Host, r: draw.Ring, v: ^Room_View, elapsed, staging: u32) -> (Transfer, fe.Error) {
    u := Transfers{host=h,ring=r}
    // The multiplayer report is sent every frame and cannot be deferred.
    _, u.before_upload = draw.tail(r)
    if assets.wear_staging {
        err:=draw.release_texture(r,resource(.Model_Wear,1))
        if err!=.None { return .Upload_Only,err }
        assets.wear_staging=false
    }
    if assets.first {
        err := start_images(h,r)
        if err != .None { return .Upload_Only,err }
        // A launch command can select a different room. Give it a fresh
        // file-read allowance and never show the original room.
        if next_room >= 0 { return .Upload_Only,.None }
    }
    if watch_assets && next_room < 0 && !busy() && room_transfer.bytes == nil {
        if err := refresh_assets(h); err != .None { return .Upload_Only,err }
    }
    switching := next_room >= 0 && !busy()
    if switching {
        if pending_document[0] != 0 {
            name := line_text(pending_document[:])
            if unsaved() || fe.select_document(h,name) != .None {
                pending_document, next_room = {}, -1
                console_log("Cannot open project map. Save pending changes and check the name.")
                return .Upload_Only,.None
            }
            next_room = cfg.ROOM_COUNT
            room_count = cfg.ROOM_COUNT+1
            rooms[next_room], pending_document = pending_document, {}
            preview.index, preview.used, preview.origin, preview.shown, preview.synced = u32(next_room),0,0,0,false
            if !read_document(h,preview) { return .Upload_Only,.Invalid }
        }
        if !follow_document(h,u32(next_room)) { return .Upload_Only,.Invalid }
        if state, err := stage_room(h,u32(next_room)); state != .Ready { return state,err }
        if !load_room(h,u32(next_room)) { return .Upload_Only,.Invalid }
        next_room = -1
    }
    u.panel,u.events = prepare_boards()
    if audio_camera_valid && !device_audio {
        u.panel += 32+elapsed*160*8
        u.events += 1
    }
    // Return the outgoing room's storage before charging the new scene.
    // Live document edits retain their slots for range updates.
    for assets.retiring > 0 {
        if len(upload_space(&u)) < 12 { return wait_for_space(r) }
        err := draw.release_mesh(r,archive.mesh_id(assets.retiring))
        if err != .None { return .Upload_Only,err }
        assets.retiring -= 1
    }
    assets.room_slots = max(assets.room_slots,len(v.meshes))
    // Retire old meshes while a cold panorama waits for a fresh read budget.
    if switching && !assets.panorama {
        for m in v.meshes {
            if m.tex == SKY_IMAGE { return .Upload_Only,.None }
        }
    }
    err := upload_images(&u,v,elapsed)
    if err == .Overflow { return wait_for_space(r) }
    if err != .None { return .Upload_Only,err }
    // The probe volume needs the same mesh bounds on first load and live edits.
    if v.pending_visibility != 0 {
        index_visibility(v,&pool.views[pool.live],v.pending_visibility)
        v.pending_visibility = 0
    }
    err = bake_exchange(&u,v)
    if err == .Overflow { return wait_for_space(r) }
    if err != .None { return .Upload_Only,err }
    lod_changed := terrain_detail(v,player_eye())
    geometry := changed || lod_changed
    if geometry {
        remaining, commands := view_reserve(&u,v,elapsed,staging)
        state, status := upload_geometry(&u,v,remaining,commands)
        if state == .Upload_Only { return state,status }
    }
    if coat_dirty || coat_sent != 0 {
        err = upload_coat(&u,v)
        if err == .Overflow {
            _, sent := draw.tail(r)
            if sent > u.before_upload { return .Upload_Only,.None }
        }
        if err != .None { return .Upload_Only,err }
        if coat_sent != 0 { return wait_for_space(r) }
        remaining, commands := view_reserve(&u,v,elapsed,staging)
        space, sent := draw.tail(r)
        if sent > u.before_upload && (remaining > u64(len(space))+8 || sent+commands > assets.commands) {
            return .Upload_Only,.None
        }
    }
    for &m,i in v.meshes {
        update := update_light(&m,v.actors)
        if m.owner != PORTAL_MESH && m.n != 0 && (update || v.dirty[i] != 0) {
            if draw.submit(r,.Mesh,m.packet[:m.n]) != .None { return .Upload_Only,.Overflow }
        }
    }
    return .Ready, .None
}
