// Room visits and document revisions go through one reader. Storage belongs
// to the baked project or editor. Growth keeps the displayed bank intact.
package simulation

import cfg "direct:cart/config"

import "core:mem"
import "core:strings"
import "computer:draw"
import fe "computer:posix"
import "engine:archive"
import "engine:mesh"

room_grade, sky_radiance: u32

project_strip :: proc(src: []byte, g: ^Height_Field, palette, dst: [^]u8, limit: mesh.Counts) -> (mesh.Counts,bool) {
    field := mesh.Field{x=g.x[:4*(g.nx+1)],z=g.z[:4*(g.nz+1)],stride=FIELD_SAMPLE}
    body, colors: []byte
    if palette != nil { colors = palette[:4+8*word_at(palette)] }
    if dst != nil {
        field.samples = g.samples[:FIELD_SAMPLE*(g.nx+1)*(g.nz+1)]
        body = dst[:36*limit.vertices+4*limit.indices]
    }
    return mesh.drape(src,field,limit,colors,body)
}

drape_mesh :: proc(m: ^Mesh, g: ^Height_Field, palette, dst: [^]u8) -> bool {
    src := m.packet
    limit := mesh.Counts{word_at(src,4),word_at(src,8),0}
    body: [^]u8
    if dst != nil {
        copy(dst[:12],src[:12])
        body = dst[12:]
    }
    size := project_strip(src[12:12+m.sweep],g,palette,body,limit) or_return
    return size == limit
}

live_room: Room_View
canonical: Contact_Table

live_scene :: proc() -> Scene {
    return {faces,face_count,raw_data(live_room.land),u32(len(live_room.land)),
            raw_data(live_room.sweeps),u32(len(live_room.sweeps)),true}
}

frame_world :: proc() -> Actor_World {
    return {live_scene(),live_room.actors,live_room.wires,&canonical,&session.revision}
}

room_path :: proc(path: ^[48]u8, index: u32, ext: string) -> bool {
    name := string(room_name(index))
    if len(name) == 0 || len(name) >= 32 || 7+len(name)+len(ext) >= len(path) { return false }
    copy(path[:],"assets/")
    copy(path[7:],name)
    copy(path[7+len(name):],ext)
    path[7+len(name)+len(ext)] = 0
    return true
}

// A portal can outgrow a tick's file grant. Keep the old room readable
// until the last chunk arrives. room_bank reclaims the staging allocation.
Room_Transfer :: struct {
    index, used: u32,
    bytes: []u8,
}
room_transfer: Room_Transfer
room_io: u32

stage_room :: proc(h: fe.Host, index: u32) -> (Transfer, fe.Error) {
    if preview != nil && preview.index == index { return .Ready, .None }
    // Each read charges its request header and path as well as the bytes returned.
    chunks := (u64(len(packaged))+cfg.RESPONSE_BYTES-1)/cfg.RESPONSE_BYTES
    if u64(room_io) >= u64(len(packaged))+(chunks+1)*(48+16) && u64(port_reads) > chunks {
        return .Ready,.None
    }
    path: [48]u8
    if !room_path(&path,index,".fbr") { return .Upload_Only,.Invalid }
    name := cast(cstring)&path[0]
    if room_transfer.bytes == nil || room_transfer.index != index {
        size, err := fe.file_size(h,string(name))
        if err != .None { return .Upload_Only,err }
        if size == 0 || size > len(packaged) || edit_chunk == 0 { return .Upload_Only,.Overflow }
        room_transfer = {}
        if size <= edit_chunk { return .Ready,.None }
        base := cast([^]u8)room_memory(size)
        if base == nil { return .Upload_Only,.No_Memory }
        room_transfer = {index,0,base[:size]}
    }
    at := room_transfer.used
    end := at + min(edit_chunk,u32(len(room_transfer.bytes))-at)
    data, err := fe.read_at(h,name,at,room_transfer.bytes[at:end])
    if err != .None { return .Upload_Only,err }
    if len(data) == 0 { return .Upload_Only,.Invalid }
    room_transfer.used += u32(len(data))
    if room_transfer.used < u32(len(room_transfer.bytes)) { return .Upload_Only,.None }
    return .Ready,.None
}

// Returning from another room reuses the accepted document. Visiting a
// packaged room while editing leaves the committed copy intact.
read_room :: proc(h: fe.Host, index: u32, bank: ^Room_Bank) -> []u8 {
    if bank.document {
        n := len(bank.data)
        if !bank.returning {
            if preview.used == 0 {
                size,err := fe.file_size(h,"mnt/preview")
                if err != .None || !preview_space(bank,size) { return nil }
                n = int(read_chunks(h,"mnt/preview",bank.data))
            } else {
                n = apply_delta(h,bank)
            }
        }
        if n <= size_of(preview.optics) { return nil }
        return bank.data[size_of(preview.optics):n]
    }
    if room_transfer.bytes != nil && room_transfer.index == index {
        n := archive.unpack(bank.data,room_transfer.used,upload[:])
        room_transfer = {}
        if n <= 0 { return nil }
        return bank.data[:n]
    }
    path: [48]u8
    if !room_path(&path,index,".fbr") { return nil }
    got := read_chunks(h,cast(cstring)&path[0],bank.data)
    if got <= 0 { return nil }
    n := archive.unpack(bank.data,u32(got),upload[:])
    if n <= 0 { return nil }
    return bank.data[:n]
}

// Old and new records are both readable here. Preserve live actor state
// first, then reuse the contact storage for the new collision geometry.
install_world :: proc(image: ^Room_Image, bank: ^Room_Bank, revising: bool) {
    sky_radiance, room_grade = image.sun, (image.flags>>16)&255
    session.panel, session.panel_w = vec_at(image.header,4), float_at(image.header,16)
    session.panel_h = session.panel_w / 1.6 // Legacy panel records contain only a width.
    session.sky_only = image.flags>>31 != 0
    starts = image.markers
    stage := &pool.views[1-pool.live]
    lights := image.lighting
    relit := !revising || string(mem.slice_to_bytes(live_room.lighting)) != string(mem.slice_to_bytes(lights))
    next := Room_View{
        wear=image.wear, wear_width=image.wear_width,
        lighting=lights,
        actors=bank.actors[:len(image.records)], wires=bank.wires[:image.links],
        meshes=image.meshes, dirty=stage.dirty[:image.slots], sweeps=stage.sweeps,
        land=image.land[:image.fields], palette=image.palette, prints=image.prints,
        instance_bytes=(image.draws-image.slots)*INSTANCE_BYTES,
    }
    if revising && next.wear_width==live_room.wear_width && string(next.wear)==string(live_room.wear) {
        next.wear_sent=live_room.wear_sent
    }
    pages: []Span
    if bank.document { pages = preview.contact_pages[:] }
    front := refresh_contacts(&image.contacts,&bank.changes,image.faces,pages)
    previous: ^Room_View
    if revising { previous = &live_room }
    entities_load(image.records,image.wires,&next,previous)
    for &m,i in image.meshes[:image.slots] {
        if m.input!="" && m.owner>=2 {actor_at(next.actors[m.owner-2]).image_mesh=u32(i+1)}
    }
    if bank.document && !revising { restore_racks(next.actors) }
    install_geometry(&next,image.meshes[:image.slots],image.land[:image.fields],
                     revising,bank.returning,&bank.changes)
    // A changed blocker can alter indirect light even when no lamp
    // shadow changed. Ignore unrelated document and actor revisions.
    spill_dirty = true
    coat_dirty = true
    coat_geometry.valid = false
    if !revising {
        radiosity_room_reset()
        probes_room_reset()
        coat_room_reset()
        scene_lights = {buffer_bytes = scene_lights.buffer_bytes}
        shadow_room_reset()
        cull_room_reset()
        brush_tool = {}
    }
    rad_geometry = rad_geometry || !revising || (rad_count != 0 && (face_count != image.faces ||
        point_count(&canonical) != point_count(&image.contacts) ||
        !same_packet(canonical.points,image.contacts.points,12*point_count(&canonical)+4*face_count*canonical.stride)))
    rad_pending = rad_pending || rad_geometry || relit
    slots := u32(0)
    for &m in next.meshes {
        if mapped(&m) {
            if m.image_dirty!=0 || m.rad_id!=resource(.Chart,slots) { rad_pending = true }
            slots += 1
        }
    }
    if slots!=rad_slots { rad_pending = true }
    // Preserve the sun view across unrelated brush and actor edits.
    if relit || casters_changed(&live_room,&next,&bank.changes) { sun_cache = {} }
    if relit || rad_geometry { shadow_invalidate(); probes_invalidate(); reflections_invalidate() }
    // Build the render index on first draw. Simulation-only hosts never need it.
    next.pending_visibility = bank.max_draws
    pool.live = 1-pool.live
    live_room = next
    prompt = ""
    canonical, faces, face_count = image.contacts, raw_data(bank.faces), image.faces
    if !revising { session.path_ticks = 0 }
    w := frame_world()
    place_faces(faces,&canonical,0,front,{},false)
    index_room_contacts()
    restore_actors(&w,session.path_ticks,revising)
}

load_room :: proc(h: fe.Host, index: u32, revising: bool = false) -> bool {
    if index >= room_count || (revising && (index != room || !in_document())) { return false }
    if !revising && room_transfer.bytes != nil && room_transfer.index == index { copy(packaged[:],room_transfer.bytes) }
    bank := room_bank(index,revising)
    data := read_room(h,index,&bank)
    image: Room_Image
    if !decode_room(&image,data,&bank) { return false }
    // Authoring names resolve through the game cart's own input grants.
    // Unbound feeds stay dark. Repatching changes the texture behind the pin.
    for &m in image.meshes[:image.slots] {
        if strings.has_prefix(m.input,"image:") {
            if port,err:=fe.named_input(h,m.input); err==.None {m.feed=draw.Image_Input(port)}
        }
    }
    mode: cstring
    if !revising {
        name := next_mode[0] != 0 ? line_text(next_mode[:]) : line_text(data[40:HEADER])
        mode = resolve_mode(name)
        if mode == nil || len(string(mode)) >= len(next_mode) { return false }
    }

    document := bank.document
    if !prepare_shop(image.records,revising) { return false }
    if document && !bank.returning {
        accept_preview(len(data))
        preview.shown = bank.generation
    }
    if !revising { transfer_finish={}; preview_faces={} }
    if !revising && !room_arena(document,index) { return false }
    if !revising {
        assets.retiring = max(assets.retiring,assets.room_slots)
        assets.room_slots = 0
    }
    install_world(&image,&bank,revising)
    if document && !bank.returning { sync_preview(&bank.changes) }
    room = index
    session.revision += 1
    acoustic_revision += 1
    pending_room = b32(revising)
    if !revising {
        next_mode = {}
        if !enter_room(mode,line_text(next_role[:]),via_portal) { return false }
        next_role, via_portal = {}, false
        session.editing = false
        if document { studio_reset() } else if !enter_cuts() { return false }
    }
    if !revising { exposure.sampling = false }
    changed = true
    return true
}
