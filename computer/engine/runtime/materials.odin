// The editor can sample every material. Only the tiles used by visible
// room meshes are uploaded, once per instance across room changes.
package simulation

import cfg "direct:cart/config"

import "core:strings"
import "engine:archive"
import "computer:draw"
import fe "computer:posix"

TILE_ROW :: 4*cfg.TILE_SIDE
TILE_BYTES :: TILE_ROW*cfg.TILE_SIDE
LAYER_CELL :: cfg.TILE_SIDE+2
LAYER_SIDE :: 2*LAYER_CELL

SHEET_ARRAY_FALLBACK :: 1 + u32(archive.Resource.Sheet_Array) + cfg.ROOM_TILES * len(archive.Resource)
CULL_FALLBACK_ID :: 1 + u32(archive.Resource.Cull_Out) + len(archive.Resource)

Assets :: struct {
    tiles: [cfg.ROOM_TILES*TILE_BYTES]u8,
    bc1: bool,
    pending_blocks: [cfg.ROOM_TILES]bool,
    coarse: [cfg.ROOM_TILES]bool,
    next_row: [cfg.ROOM_TILES]u32,
    commands: u32,
    first, panorama: bool,
    resident: [cfg.ROOM_TILES][3]bool,
    sheet_array_pending: [cfg.ROOM_TILES]bool,
    sheet_array_ready: [cfg.ROOM_TILES]bool,
    sheet_array_allocated: [cfg.ROOM_TILES]bool,
    sheet_array_side: [cfg.ROOM_TILES]u32,
    sheet_array_layers: [cfg.ROOM_TILES]u32,
    fallbacks_ready: bool,
    model_wear_live, wear_staging: bool,
    grade, prints: u32,
    room_slots, retiring: int,
}
assets: Assets

watch_assets: bool

// The host publishes complete transactions only between transfers. Resident
// images outside the change list and open editor documents keep their state.
refresh_assets :: proc(h: fe.Host) -> fe.Error {
    for row in assets.next_row { if row != 0 { return .None } }
    n := read_chunks(h,"mnt/patch",upload[:])
    if n < 0 { return .Invalid }
    if n == 0 { return .None }
    paths := string(upload[:n])
    current: [48]byte
    room_path(&current,room,".fbr")
    for path in strings.split_iterator(&paths,"\n") {
        if len(path) == 0 { continue }
        if path == string(cstring(&current[0])) && !in_document() { next_room = i32(room) }
        if path == "assets/sky.rgba" { assets.panorama = false }
        if path == "assets/materials.rgba" {
            if !read_image(h,"assets/materials.rgba",assets.tiles[:len(assets.tiles)-TILE_BYTES],false) { return .Invalid }
            for i in 0..<cfg.ROOM_TILES { assets.resident[i][0] = false }
        }
        for sheet,i in cfg.sheet_paths {
            if path == string(sheet) || path == string(cfg.sheet_tails[i].path) {
                assets.resident[i][1] = false
                assets.sheet_array_ready[i] = false
                assets.sheet_array_pending[i] = false
            }
            if path == string(cfg.tile_blocks[i]) { assets.resident[i][0] = false }
            if cfg.ROOM_LAYERS { assets.resident[i][2] = false }
        }
    }
    return .None
}

// System calls cannot write into TX. Use the loader's bounded staging buffer
// only for reads that target a borrowed ring packet.
read_image :: proc(h: fe.Host, path: cstring, pixels: []u8, stage: bool) -> bool {
    n := read_chunks(h,path,pixels,stage)
    return int(n) == len(pixels)
}

start_images :: proc(h: fe.Host, r: draw.Ring) -> fe.Error {
    // Defer these reads until the first tick. Init can already be reading
    // a whole document and its compiled room.
    images := len(assets.tiles)-TILE_BYTES
    if
       (images > 0 && !read_image(h,"assets/materials.rgba",assets.tiles[:images],false)) {
        return .Invalid
    }
    for &b in assets.tiles[images:] { b = 255 }

    space, _ := draw.tail(r)
    packet, pixels := draw.texture_packet(space,FONT_TEXTURE,cfg.TILE_SIDE,cfg.TILE_SIDE)
    if pixels == nil { return .Overflow }
    for &b in pixels { b = 0 }
    for bits,i in engine_font()[:95*16] {
        // Sixteen glyphs per row, each with sixteen scanlines.
        x, y := i/16%16*8, i/256*16+i%16
        for j in 0..<8 {
            ink := bits & (128 >> u32(j)) != 0
            put_word(raw_data(pixels),u32(4*(y*cfg.TILE_SIDE+x+j)),ink ? 0xffffffff : 0xff11110c)
        }
    }
    if draw.submit(r,.Texture,packet) != .None || !hooks.upload(h,r) { return .Overflow }
    if caps,status:=draw.gpu_caps(h); status==.None {
        _,err:=draw.format_info(&caps,.BC1)
        assets.bc1=err==.None && cfg.TILE_SIDE%128==0 && TILE_BYTES/8<=cfg.UPLOAD_BYTES
    }
    assets.first = false
    return .None
}

tile_pixels :: proc(id: u32) -> []u8 {
    return assets.tiles[(id-1)*TILE_BYTES:id*TILE_BYTES]
}

// The gap around each of six terrain cells wraps within its own tile.
terrain_pixels :: proc(h: fe.Host, dst: []u8, tile: u32) -> bool {
    saved := arena.used
    defer arena.used = saved
    loaded: u32
    sheet: []u8
    for i in 0..<6 {
        source_tile := tile if i == 0 else cfg.layer_images[i-1]
        src := tile_pixels(tile if source_tile == 0 else source_tile)
        // The four opaque layers have four spare alpha channels. Store
        // turf XY in the first pair, cliff XY in the second.
        source := tile if i < 2 else cfg.layer_images[0]
        if source == 0 || source > cfg.ROOM_TILES { return false }
        if loaded != source {
            // Terrain needs two normal sources, only while packing its layers.
            arena.used = saved
            size := cfg.sheet_offsets[source]-cfg.sheet_offsets[source-1]
            ptr := cast([^]u8)room_memory(size)
            if ptr == nil { return false }
            sheet = ptr[:size]
            if !read_image(h,cfg.sheet_paths[source-1],sheet,false) { return false }
            loaded = source
        }
        normals: []u8
        side := int(cfg.sheet_sides[source-1])
        stride := 4*side
        for slot in 0..<side {
            if sheet[2*stride+4*slot+3]&1 == 0 { continue }
            first := (6+int(sheet[3*stride+4*slot+3])*(side+2))*stride
            normals = sheet[first:][:side*stride]
            break
        }
        origin := 4*LAYER_CELL*(i%2+i/2*LAYER_SIDE)
        for y in 0..<LAYER_CELL {
            line := dst[origin+4*y*LAYER_SIDE:][:4*LAYER_CELL]
            row := src[(y+cfg.TILE_SIDE-1)%cfg.TILE_SIDE*TILE_ROW:][:TILE_ROW]
            copy(line[:4],row[TILE_ROW-4:])
            copy(line[4:],row)
            copy(line[4+TILE_ROW:],row[:4])
            for x in 0..<LAYER_CELL {
                nx := (x+cfg.TILE_SIDE-1)%cfg.TILE_SIDE*side/cfg.TILE_SIDE
                ny := (y+cfg.TILE_SIDE-1)%cfg.TILE_SIDE*side/cfg.TILE_SIDE
                at := ny*stride+4*nx
                line[4*x+3] = normals[at+i%2] if len(normals) != 0 else 128
            }
        }
    }
    return true
}

// File reads cannot alias TX. Stage only the bytes of this texture packet,
// retaining the next row across transfer-only ticks.
stream_sheet :: proc(h: fe.Host, path: cstring, offset: u32, dst: []u8) -> bool {
    at := u32(0)
    for at < u32(len(dst)) {
        n := min(u32(len(dst))-at,cfg.UPLOAD_BYTES)
        part,err := fe.read_at(h,path,offset+at,upload[:n])
        if err != .None || len(part)==0 { return false }
        copy(dst[at:],part)
        at += u32(len(part))
    }
    return true
}

layer_texture :: proc(tex: u32) -> bool {
    return cfg.ROOM_LAYERS && is_resource(tex,.Terrain) && image_index(tex)<cfg.ROOM_TILES
}

upload_tile :: proc(u: ^Transfers, id: u32) -> fe.Error {
    if id == SKY_IMAGE {
        if assets.panorama { return .None }
        packet,pixels := draw.texture_packet(upload_space(u),id,cfg.PANORAMA_W,cfg.PANORAMA_W/2)
        if pixels == nil { return .Overflow }
        if !read_image(u.host,"assets/sky.rgba",pixels,true) { return .Invalid }
        if !send_image(u,packet) { return .Overflow }
        assets.panorama = true
        return .None
    }
    sheet, layer := sheet_texture(id), layer_texture(id)
    if !tile_texture(id) && !sheet && !layer { return .None }
    i := image_index(id)
    present := &assets.resident[i][1 if sheet else 2 if layer else 0]
    if present^ { return .None }
    if !sheet && !layer && assets.bc1 && len(cfg.tile_blocks[i])>0 { return upload_blocks(u,id) }
    w := u32(layer ? LAYER_SIDE : cfg.TILE_SIDE)
    h := u32(3*LAYER_CELL) if layer else w
    path: cstring
    if sheet {
        tile := i+1
        bytes := cfg.sheet_offsets[tile]-cfg.sheet_offsets[tile-1]
        w = cfg.sheet_sides[tile-1]
        path=cfg.sheet_paths[tile-1]
        if assets.coarse[tile-1] {
            tail:=cfg.sheet_tails[tile-1]
            w,bytes,path=cfg.TILE_SIDE,tail.bytes,tail.path
        }
        h = bytes/(4*w)
        // The row update protocol charges the whole image once. Keep
        // partial sheets invisible until every stripe has been submitted.
        if assets.next_row[tile-1] != 0 || bytes > cfg.TEXTURE_PACKET_BYTES || int(bytes)+16 > len(upload_space(u)) {
            next := &assets.next_row[tile-1]
            stride := 4*w
            for next^ < h {
                space := upload_space(u)
                if len(space) <= 16 { return .Overflow }
                count := min(h-next^,u32(min(len(space)-16,cfg.TEXTURE_PACKET_BYTES))/stride)
                if count == 0 { return .Overflow }
                stripe, dst := draw.texture_rows_packet(space,id,w,h,next^,count)
                if dst == nil { return .Overflow }
                if !stream_sheet(u.host,path,next^*stride,dst) { return .Invalid }
                if !send_image(u,stripe) { return .Overflow }
                next^ += count
            }
            next^ = 0
            present^ = true
            queue_sheet_array(i, w, h)
            return .None
        }
    }
    packet, pixels := draw.texture_packet(upload_space(u),id,w,h)
    if pixels == nil { return .Overflow }
    if sheet {
        if !stream_sheet(u.host,path,0,pixels) { return .Invalid }
    } else if layer {
        if !terrain_pixels(u.host,pixels,i+1) { return .Invalid }
    } else {
        copy(pixels,tile_pixels(i+1))
    }
    if !send_image(u,packet) { return .Overflow }
    present^ = true
    if sheet { queue_sheet_array(i, w, h) }
    return .None
}

@(private="file")
sheet_array_layout :: proc(w, h: u32) -> (layers: u32, ok: bool) {
    if w < 16 || (w & (w - 1)) != 0 || h <= 5 { return 0, false }
    mip_r := w / 2
    for n := w; n > 1; n /= 2 { mip_r += 2 }
    per := w + 2 + mip_r
    if (h - 5) % per != 0 { return 0, false }
    layers = (h - 5) / per
    return layers, layers >= 1
}

@(private="file")
queue_sheet_array :: proc(i, w, h: u32) {
    layers, ok := sheet_array_layout(w, h)
    assets.sheet_array_ready[i] = false
    if !ok {
        assets.sheet_array_pending[i] = false
        return
    }
    assets.sheet_array_side[i] = w
    assets.sheet_array_layers[i] = layers
    assets.sheet_array_pending[i] = true
}

sheet_array_for :: proc(tex: u32) -> u32 {
    if sheet_texture(tex) {
        i := image_index(tex)
        // The last sheet is white procedural stock and needs no image array.
        if i+1==cfg.ROOM_TILES && len(live_room.wear)!=0 { return resource(.Model_Wear) }
        if assets.sheet_array_ready[i] {
            return resource(.Sheet_Array, i)
        }
    }
    return SHEET_ARRAY_FALLBACK
}

ensure_material_fallbacks :: proc(r: draw.Ring) -> fe.Error {
    if assets.fallbacks_ready { return .None }
    fb_img := draw.GPU_Image{SHEET_ARRAY_FALLBACK, 1, 1, .RGBA8, 1}
    draw.attachment_slice(r, fb_img, .Array, 1, 0, level = 0, batches = 0, load = .Clear) or_return
    draw.storage(r, CULL_FALLBACK_ID, 64) or_return
    assets.fallbacks_ready = true
    return .None
}

// Promote newly uploaded power-of-two finish sheets into native mipmapped texture_2d_array
// textures on the GPU (zero TX payload bytes via GPU-to-GPU copy_box + generate_layer_mips),
// allowing material.mesh.bento to use 2 hardware Aniso4 taps instead of 32 software taps.
build_sheet_arrays :: proc(r: draw.Ring) -> fe.Error {
    ensure_material_fallbacks(r) or_return
    built := 0
    for i in u32(0)..<cfg.ROOM_TILES {
        if !assets.sheet_array_pending[i] || !assets.resident[i][1] { continue }
        if built >= 2 { break }
        side := assets.sheet_array_side[i]
        layers := assets.sheet_array_layers[i]
        levels := draw.mip_count(side, side)
        space, sent := draw.tail(r)
        need_cmds := 4 + layers + 2 * layers * max(u32(1), levels - 1)
        if sent + need_cmds + 512 >= assets.commands || len(space) < 1024 * 1024 { break }
        arr_id := resource(.Sheet_Array, i)
        if assets.sheet_array_allocated[i] {
            draw.release_image(r, arr_id) or_return
            assets.sheet_array_allocated[i] = false
        }
        arr_img := draw.GPU_Image{arr_id, side, side, .RGBA8, levels}
        draw.attachment_slice(r, arr_img, .Array, layers, 0, level = 0, batches = 0, load = .Clear) or_return
        sheet_id := resource(.Sheet, i)
        for l in u32(0)..<layers {
            src := draw.GPU_Location{sheet_id, (6 + l * (side + 2)) << 16, 0, 0}
            dst := draw.GPU_Location{arr_id, 0, 0, l}
            draw.copy_box(r, src, dst, {side, side, 1, 0, 0}) or_return
        }
        if levels > 1 {
            draw.generate_layer_mips(r, arr_img, .Array, layers) or_return
        }
        assets.sheet_array_allocated[i] = true
        assets.sheet_array_ready[i] = true
        assets.sheet_array_pending[i] = false
        built += 1
    }
    return .None
}

screen_id :: proc(port: u32) -> u32 {
    // Board images are owned by this room, separate from mounted displays.
    return resource(.Board,port)
}

// The CRT and colour strip both replace one resident image. A disconnected
// CRT releases its backing by publishing one transparent pixel.
upload_images :: proc(u: ^Transfers, v: ^Room_View) -> fe.Error {
    for &pending,i in assets.pending_blocks {
        if !pending { continue }
        if len(upload_space(u))<32 { return .Overflow }
        draw.storage(u.ring,resource(.Staging,u32(i)),0) or_return
        pending=false
    }
    // The closest user of a shared material sets residency. Moving models
    // and explicit UVs keep full detail. Complete any pending stripe first.
    eye:=player_eye()
    pixels:=focal()
    near: [cfg.ROOM_TILES]bool
    for &m in v.meshes {
        if m.n==0 || !sheet_texture(m.tex) { continue }
        i:=image_index(m.tex)
        if !m.static_surface || pixels<=0 || session.editing { near[i]=true; continue }
        delta:=eye-m.material_bounds.centre
        d2:=f32(0)
        for a in 0..<3 {
            d:=max(abs(delta[a])-m.material_bounds.half[a],0)
            d2+=d*d
        }
        radius:=pixels/(cfg.TILE_SIDE*cfg.sheet_tails[i].scale)
        if !assets.coarse[i] { radius*=1.5 }
        if d2<=radius*radius { near[i]=true }
    }
    for &m in v.meshes {
        if sheet_texture(m.tex) && m.n!=0 {
            i:=image_index(m.tex)
            coarse:=!near[i] && cfg.sheet_tails[i].bytes!=0
            if assets.next_row[i]==0 && coarse!=assets.coarse[i] {
                if assets.resident[i][1] {
                    if len(upload_space(u))<24 { return .Overflow }
                    draw.release_texture(u.ring,m.tex) or_return
                }
                assets.coarse[i]=coarse
                assets.resident[i][1]=false
                assets.sheet_array_ready[i]=false
                assets.sheet_array_pending[i]=false
            }
        }
        if m.n != 0 {
            err := upload_tile(u,m.tex)
            if err != .None { return err }
        }
    }
    grade := active_grade()
    if !session.using_screen && grade != 0 && grade != assets.grade {
        if grade >= len(cfg.grades) { return .Invalid }
        path, n := cfg.grades[grade].file, cfg.grades[grade].edge
        packet, pixels := draw.texture_packet(upload_space(u),GRADE_IMAGE,n*n,n)
        if pixels == nil { return .Overflow }
        if !read_image(u.host,path,pixels,true) { return .Invalid }
        if !send_image(u,packet) { return .Overflow }
        assets.grade = grade
    }
    return .None
}

// A CRT has a resident image. If several displays change together, keep
// presenting the room and resume with the first deferred display next tick.
next_screen: int

screens_dirty :: proc() -> bool {
    for b in boards { if b.revision != b.image { return true } }
    return false
}

upload_screens :: proc(u: ^Transfers) -> fe.Error {
    path: Label
    deferred := -1
    for offset in 0..<len(boards) {
        i := (next_screen+offset)%len(boards)
        b := boards[i]
        if b.revision == b.image { continue }
        w, h := b.revision != 0 ? b.w : 1, b.revision != 0 ? b.h : 1
        space := upload_space(u)

        // Read the latest scanout into the uncommitted ring tail. The
        // previous image belongs to this physical port across room edits.
        if len(space) < 16 || u64(w)*u64(h) > u64(len(space)-16)/4 {
            if deferred < 0 { deferred = i }
            continue
        }
        pixels := space[16:][:4*w*h]
        if b.revision == 0 {
            put_word(raw_data(pixels),0,0)
        } else if !read_image(u.host,pin_file(b,&path,".crt"),pixels,true) {
            return .Invalid
        }
        present_screen(u,b,space,pixels,w,h) or_return
        b.image = b.revision
    }
    next_screen = max(0,deferred)
    return .None
}

// Submit one band at most, regardless of the number of dirty scanlines.
// A changed size or recycled port always defines the entire GPU image.
present_screen :: proc(u: ^Transfers, b: ^Board, space, pixels: []u8, w,h: u32) -> fe.Error {
    stride := int(w)*4
    first, end := 0, int(h)
    size := [2]u32{w,h}
    if b.scanout_size == size {
        first,end = draw.changed_rows(b.scanout[:len(pixels)],pixels,stride)
        if first == end { return .None }
    }

    packet, dst := draw.texture_rows_packet(space,screen_id(b.port),w,h,u32(first),u32(end-first))
    if dst == nil { return .Invalid }
    resume := first
    if len(b.scanout_sums) < int(h) {
        _ = room_reserve(&b.scanout_sums,h,h)
        resume = 0
    }
    light := screen_mean(pixels,int(w),resume,end,b.scanout_sums)
    // The packet starts at the ring tail. Compact in place after lighting
    // has consumed the source pixels, including any unchanged trailing rows.
    if first != 0 { copy(dst,pixels[first*stride:end*stride]) }
    // If optional comparison storage cannot grow, keep sending full bands.
    if room_reserve(&b.scanout,u32(len(pixels)),u32(len(pixels))) {
        copy(b.scanout[first*stride:end*stride],dst)
        b.scanout_size = size
    } else { b.scanout_size = {} }
    if !send_image(u,packet) {
        b.scanout_size = {}
        return .Overflow
    }
    if b.radiance != light { spill_dirty=true; b.radiance=light }
    return .None
}

// The validator holds each copy source through the end of the transaction.
// Retire these small upload buffers at the next tick.
// A retry must never publish an allocated but unfilled texture.
upload_blocks :: proc(u: ^Transfers,id:u32) -> fe.Error {
    i:=image_index(id)
    staging:=resource(.Staging,i)
    N :: TILE_BYTES/8
    _,sent:=draw.tail(u.ring)
    if sent+u.events+4>assets.commands || len(upload_space(u))<N+256 { return .Overflow }
    blocks:=upload[:N]
    if !read_image(u.host,cfg.tile_blocks[i],blocks,false) { return .Invalid }
    draw.storage(u.ring,staging,N,data=blocks) or_return
    draw.allocate_image(u.ring,{id,cfg.TILE_SIDE,cfg.TILE_SIDE,.BC1,1}) or_return
    draw.gpu_copy(u.ring,staging,id,0,0,cfg.TILE_SIDE,cfg.TILE_SIDE) or_return
    assets.pending_blocks[i]=true
    assets.resident[i][0]=true
    return .None
}
