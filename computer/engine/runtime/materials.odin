// The editor can sample every material. Only the tiles used by visible
// room meshes are uploaded, once per instance across room changes.
package simulation

import cfg "direct:cart/config"

import "core:strings"
import "engine:archive"
import "engine:material/sheetlayout"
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
    changed_sheet: [cfg.ROOM_TILES]bool,
    max_edge: u32,
    streams: [cfg.ROOM_TILES]Finish_Stream,
    next_finish: int,
    idle_bytes: u64,
    retire_tile: [cfg.ROOM_TILES]bool,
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
    fallbacks_ready, finish_cached: bool,
    stock_header: bool,
    cache_height: u32,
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
    invalidate :: proc(i:int) {
        if assets.resident[i][0] {
            assets.retire_tile[i] = true
            assets.resident[i][0] = false
        }
    }
    for path in strings.split_iterator(&paths,"\n") {
        if len(path) == 0 { continue }
        if path == string(cstring(&current[0])) && !in_document() { next_room = i32(room) }
        if path == "assets/sky.rgba" { assets.panorama = false }
        if path == "assets/materials.rgba" {
            if !read_image(h,"assets/materials.rgba",assets.tiles[:len(assets.tiles)-TILE_BYTES],false) { return .Invalid }
            for i in 0..<cfg.ROOM_TILES { invalidate(i) }
        }
        for sheet,i in cfg.sheet_paths {
            if path == string(sheet) || path == string(cfg.sheet_tails[i].path) || path == string(cfg.sheet_blocks[i].path) {
                assets.streams[i].invalid = true
                assets.changed_sheet[i] = true
                assets.resident[i][1] = false
                assets.sheet_array_ready[i] = false
                assets.sheet_array_pending[i] = false
            }
            if path == string(cfg.tile_blocks[i]) { invalidate(i) }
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
    rows := fe.read_at(h,"/lib/bitmap/spleen",0,font_rows[:]) or_return
    if len(rows)!=len(font_rows) { return .Invalid }
    for bits,i in rows {
        // Sixteen glyphs per row, each with sixteen scanlines.
        x, y := i/16%16*8, i/256*16+i%16
        for j in 0..<8 {
            ink := bits & (128 >> u32(j)) != 0
            put_word(raw_data(pixels),u32(4*(y*cfg.TILE_SIDE+x+j)),ink ? 0xffffffff : 0xff11110c)
        }
    }
    if draw.submit(r,.Texture,packet) != .None || !hooks.upload(h,r) { return .Overflow }
    // A scissored full-tile triangle clears one retained reverse-Z page.
    points := [3]draw.Vertex{}
    points[0].p = {-1,-1,0}
    points[1].p = {3,-1,0}
    points[2].p = {-1,3,0}
    order := [3]u32{0,1,2}
    draw.mesh(r,archive.game_mesh(.Shadow_Clear),points[:],order[:]) or_return
    if caps,status:=draw.gpu_caps(h); status==.None {
        assets.max_edge=caps.max_edge
        _,err:=draw.format_info(&caps,.BC1)
        assets.bc1=err==.None && cfg.TILE_SIDE%128==0 && TILE_BYTES/8<=cfg.UPLOAD_BYTES
    }
    assets.first = false
    return .None
}

opaque_tile :: proc(pixels: []u8) -> bool {
    for i:=3; i<len(pixels); i+=4 { if pixels[i]!=255 { return false } }
    return true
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
    // GPU image allocation requires a vacant handle, even for BC1 to BC1.
    if !sheet && !layer && assets.retire_tile[i] {
        if len(upload_space(u))<24 { return .Overflow }
        draw.release_texture(u.ring,id) or_return
        assets.retire_tile[i] = false
    }
    // A live recook may introduce transparency while the base pack still
    // names opaque blocks. The current picker pixels own this decision.
    if !sheet && !layer && assets.bc1 && len(cfg.tile_blocks[i])>0 && opaque_tile(tile_pixels(i+1)) {
        return upload_blocks(u,id)
    }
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
    if i+1 == cfg.ROOM_TILES {
        assets.finish_cached = false
        // An unmapped sheet has just the header and one white layer.
        // Its width is the number of materials, often not a power of two.
        assets.stock_header = w > 0 && w <= 1024 && (h == 5+w+2 || (sheet_array_layout(w,h) or_else 0) == 1)
    }
    if cfg.sheet_blocks[i].side!=0 { return }
    layers, ok := sheet_array_layout(w, h)
    assets.sheet_array_ready[i] = false
    if !ok {
        assets.sheet_array_layers[i] = 0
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
        if assets.streams[i].live!=0 { return assets.streams[i].live }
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

// Copy the cooked levels directly. The packed sheet and hardware sampler
// then share the same alpha-weighted, linear-light mip chain.
build_sheet_arrays :: proc(r: draw.Ring) -> fe.Error {
    ensure_material_fallbacks(r) or_return
    // Only the white stock sheet can substitute a procedural cache. A
    // reuploaded header invalidates it, a brush edit or stroke does not.
    white :: cfg.ROOM_TILES-1
    height := u32(3083) if grain_table >= 2 && assets.max_edge >= 3083 else u32(2057)
    if grain_table >= 1 && (!assets.finish_cached || assets.cache_height != height) &&
       assets.resident[white][1] && assets.max_edge >= height && assets.stock_header {
        assets.cache_height = height
        draw.dispatch(r,cfg.FINISH_CACHE_PROGRAM,resource(.Finish_Cache),1024,height,{resource(.Sheet,white),0}) or_return
        assets.finish_cached = true
    }
    for i in u32(0)..<cfg.ROOM_TILES {
        if !assets.sheet_array_pending[i] || !assets.resident[i][1] { continue }
        side := assets.sheet_array_side[i]
        layers := assets.sheet_array_layers[i]
        levels := draw.mip_count(side, side)
        space, sent := draw.tail(r)
        // A sheet is published atomically. Leave room for the scene pass.
        need_cmds := 4 + layers * levels
        if sent + need_cmds + 512 >= assets.commands || len(space) < 1024 * 1024 + int(need_cmds)*64 { break }
        arr_id := resource(.Sheet_Array, i)
        if assets.sheet_array_allocated[i] {
            draw.release_image(r, arr_id) or_return
            assets.sheet_array_allocated[i] = false
        }
        arr_img := draw.GPU_Image{arr_id, side, side, .RGBA8, levels}
        draw.attachment_slice(r, arr_img, .Array, layers, 0, level = 0, batches = 0, load = .Clear) or_return
        sheet_id := resource(.Sheet, i)
        for l in u32(0)..<layers {
            for level in u32(0)..<levels {
                width := side >> level
                x, y := sheetlayout.origin(side, layers, l, width)
                src := draw.GPU_Location{sheet_id, x | (y << 16), 0, 0}
                dst := draw.GPU_Location{arr_id, 0, level, l}
                draw.copy_box(r, src, dst, {width, width, 1, 0, 0}) or_return
            }
        }
        assets.sheet_array_allocated[i] = true
        assets.sheet_array_ready[i] = true
        assets.sheet_array_pending[i] = false
    }
    return .None
}

screen_id :: proc(port: u32) -> u32 {
    // Board images are owned by this room, separate from mounted displays.
    return resource(.Board,port)
}

// The CRT and colour strip both replace one resident image. A disconnected
// CRT releases its backing by publishing one transparent pixel.
upload_images :: proc(u: ^Transfers, v: ^Room_View, elapsed: u32) -> fe.Error {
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
    wanted: [cfg.ROOM_TILES]u32
    present: [cfg.ROOM_TILES]bool
    for &m in v.meshes {
        if m.n==0 || !sheet_texture(m.tex) { continue }
        i:=image_index(m.tex)
        if cfg.sheet_blocks[i].side!=0 {
            present[i]=true
            wanted[i]=max(wanted[i],finish_side(&m,i,eye,pixels))
            continue
        }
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
    // Interleave two compressed stripes so a large print cannot block
    // smaller ones. Expanded bands already cost up to eight times as much.
    // Reserve half the syscall allowance for other work, including panels.
    // Retire obsolete images even after exhausting this frame's allowance.
    HOLD_UNITS :: 5*300
    start:=assets.next_finish
    idle:=assets.idle_bytes
    stripes:=2 if assets.bc1 else 1
    requests:=max(1,int(room_io/2)/(cfg.UPLOAD_BYTES+528))
    for step in 0..<len(wanted) {
        i:=(start+step)%len(wanted)
        if cfg.sheet_blocks[i].side==0 { continue }
        s:=&assets.streams[i]
        side:=wanted[i]
        if !present[i] || side>=s.side { s.cooling=0 }
        else {
            // Keep recent detail for short return trips. Idle chains may
            // only borrow a fraction of the host's live asset allowance.
            s.cooling+=min(elapsed,HOLD_UNITS-s.cooling)
            bytes:=u64(s.side)*u64(s.side)*(2 if assets.bc1 else 16)/3+32
            if s.cooling<HOLD_UNITS && bytes<=idle {
                side=s.side
                idle-=bytes
            }
        }
        before:=requests
        stream_finish(u,u32(i),side,&requests,&stripes) or_return
        if requests<before { assets.next_finish=(i+1)%len(wanted) }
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

// The sheet remains usable throughout a promotion. Swap the sampled array
// only after the last block, and retire the old handle on the next tick.
Finish_Stream :: struct {
    live, side, incoming, target, retire: u32,
    offset, level, row, cooling: u32,
    staging, invalid: bool,
}

finish_side :: proc(m: ^Mesh, i: u32, eye: Vec, pixels: f32) -> u32 {
    limit:=cfg.sheet_blocks[i].side
    for limit>assets.max_edge && limit>0 { limit/=2 }
    if limit<=cfg.TILE_SIDE { return 0 }
    if !m.has_bounds || pixels<=0 { return limit }
    box:=m.material_bounds
    delta:=box.centre-eye
    if dot(delta,player_gaze()) < -(box.half.x+box.half.y+box.half.z) { return 0 }
    d2:=f32(0)
    for a in 0..<3 {
        d:=max(abs(delta[a])-box.half[a],0)
        d2+=d*d
    }
    // Explicit UVs span a print or prop. Tiled surfaces repeat per metre.
    extent:=2*max(box.half.x,box.half.y,box.half.z) if m.finish!=0 else f32(1)
    projected:=extent*pixels
    s:=assets.streams[i]
    side:=u32(cfg.TILE_SIDE)
    for side<limit {
        scale:=f32(side)
        if max(s.target,s.side)>side { scale*=0.75 }
        if projected*projected<=d2*scale*scale { break }
        side*=2
    }
    return side if side>cfg.TILE_SIDE else 0
}

// Devices without BC support expand the same opaque blocks, one band at
// a time. There is no second uncompressed high-resolution file.
expand_bc1 :: proc(src,dst: []byte, w,h,pitch: u32) {
    rgb:=proc(c:u32)->[3]u32 {
        v:=[3]u32{c>>11,c>>5&63,c&31}
        return {v.x<<3|v.x>>2,v.y<<2|v.y>>4,v.z<<3|v.z>>2}
    }
    for y:=u32(0); y<h; y+=4 {
        for x:=u32(0); x<w; x+=4 {
            b:=src[8*((y/4)*((w+3)/4)+x/4):]
            a,c:=rgb(u32(b[0])|u32(b[1])<<8),rgb(u32(b[2])|u32(b[3])<<8)
            palette:=[4][3]u32{a,c,(2*a+c)/3,(a+2*c)/3}
            for j in 0..<min(4,h-y) {
                for k in 0..<min(4,w-x) {
                    colour:=palette[(b[4+j]>>(2*k))&3]
                    out:=dst[(y+j)*pitch+(x+k)*4:]
                    out[0],out[1],out[2],out[3]=u8(colour.r),u8(colour.g),u8(colour.b),255
                }
            }
        }
    }
}

stream_finish :: proc(u: ^Transfers,i,wanted: u32,requests,stripes: ^int) -> fe.Error {
    s:=&assets.streams[i]
    r:=u.ring
    staging:=resource(.Staging,cfg.ROOM_TILES+i)
    _,sent:=draw.tail(r)
    chain:=cfg.sheet_blocks[i]
    levels:=draw.mip_count(chain.side,chain.side)
    capacity:=u32(cfg.UPLOAD_BYTES) if assets.bc1 else u32(cfg.UPLOAD_BYTES*8)
    if sent+u.events+levels+4>assets.commands || len(upload_space(u))<int(512+64*levels+capacity) { return .None }
    if s.retire!=0 { draw.release_image(r,s.retire) or_return; s.retire=0 }
    if s.invalid || wanted==0 {
        if s.incoming!=0 { draw.release_image(r,s.incoming) or_return }
        if s.live!=0 { draw.release_image(r,s.live) or_return }
        if s.staging { draw.storage(r,staging,0) or_return }
        s^={}
        return .None
    }
    if s.incoming!=0 && s.target>wanted {
        draw.release_image(r,s.incoming) or_return
        s.incoming,s.target=0,0
    }
    if s.incoming==0 && s.side==wanted {
        if s.staging { draw.storage(r,staging,0) or_return; s.staging=false }
        return .None
    }
    if wanted>s.side && (stripes^==0 || requests^==0) { return .None }
    if s.incoming==0 {
        // Publish useful intermediate levels even after a camera jump.
        target:=min(wanted,2*max(s.side,u32(cfg.TILE_SIDE)))
        id:=resource(.Sheet_Array,i)
        if id==s.live { id=resource(.Sheet_Array,cfg.ROOM_TILES+1+i) }
        img:=draw.GPU_Image{id,target,target,.BC1,draw.mip_count(target,target)}
        if !assets.bc1 { img.format=.RGBA8 }
        draw.allocate_image(r,img,layers=1) or_return
        s.incoming,s.target=id,target
        s.level,s.row,s.offset=0,0,0
        for n:=chain.side; n>target; n/=2 { s.offset+=n*n/2 }
    }
    // A transfer reads one contiguous range. Pack its smaller mips into the
    // same staging buffer, with WebGPU's 256-byte buffer-to-image row pitch.
    Band :: struct { n, y, count, pitch, start, offset: u32 }
    bands: [size_of(u32)*8]Band
    total,used,count:=u32(0),u32(0),0
    first,row:=s.level,s.row
    for n:=s.target>>s.level; n>s.side; n/=2 {
        stride:=max(4,n)*2
        pitch:=(stride+255)&~u32(255) if assets.bc1 else (4*n+255)&~u32(255)
        rows:=min((max(4,n)-s.row)/4,(cfg.UPLOAD_BYTES-total)/stride)
        rows=min(rows,(capacity-used)/(pitch if assets.bc1 else 4*pitch))
        if rows==0 { break }
        bands[count]={n,s.row,rows,pitch,used,total}
        count+=1
        total+=rows*stride
        used+=pitch*(rows if assets.bc1 else min(n,rows*4))
        s.row+=rows*4
        if s.row<n { break }
        s.level+=1
        s.row=0
    }
    if total!=0 {
        requests^-=1
        data_in,err:=fe.read_at64(u.host,string(chain.path),u64(s.offset),upload[:total],try_read=true)
        if err==.Again {
            s.level,s.row=first,row
            return .None
        }
        if err!=.None || len(data_in)!=int(total) { return .Invalid }
        stripes^-=1
        saved:=arena.used
        defer arena.used=saved
        data:=upload[:total]
        if !assets.bc1 || used!=total {
            tmp:=cast([^]byte)room_memory(used)
            if tmp==nil { return .No_Memory }
            data=tmp[:used]
            for &b in data { b=0 }
            for band in bands[:count] {
                src,dst:=upload[band.offset:total],data[band.start:]
                if assets.bc1 {
                    stride:=max(4,band.n)*2
                    for j in 0..<band.count { copy(dst[j*band.pitch:][:stride],src[j*stride:][:stride]) }
                } else { expand_bc1(src,dst,band.n,min(band.n,band.count*4),band.pitch) }
            }
        }
        draw.storage(r,staging,capacity,data=data) or_return
        s.staging=true
        for band,k in bands[:count] {
            w:=max(4,band.n) if assets.bc1 else band.n
            draw.copy_box(r,{staging,band.start,0,0},{s.incoming,band.y<<16,first+u32(k),0},{w,min(w,band.count*4),1,0,0}) or_return
        }
        s.offset+=total
    }
    if s.target>>s.level>s.side { return .None }

    // Promotions and demotions share an identical suffix. Copy those levels
    // locally rather than fetching, decoding or uploading them again.
    for n:=s.target>>s.level; n>0; n/=2 {
        src_level:=draw.mip_count(s.side,s.side)-draw.mip_count(n,n)
        w:=max(4,n) if assets.bc1 else n
        draw.copy_box(r,{s.live,0,src_level,0},{s.incoming,0,s.level,0},{w,w,1,0,0}) or_return
        s.level+=1
    }
    s.retire,s.live,s.side=s.live,s.incoming,s.target
    s.incoming,s.target=0,0
    return .None
}
