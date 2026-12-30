// Each cart owns its voices and clock. One-shot cues may steal another
// one-shot from their own pool. Loops and the editor preview have fixed slots.
package simulation

import layout "engine:layout"

import cfg "direct:cart/config"

import "computer:audio"
import kv "computer:kv3"
import "core:math/linalg"
import "engine:archive"
import "computer:draw"
import "core:mem"
import "core:math"
import fe "computer:posix"
import le "core:encoding/endian"

LOCAL :: 12
POSITIONAL :: 16
PREVIEW :: LOCAL + POSITIONAL
BLOCK_FRAMES :: 5120
PAGE_BYTES :: 40 + 16*(BLOCK_FRAMES/20)

Bus :: layout.Bus
volume := f32(0.68)
master_gain := f32(1)
bus_gain := [Bus]f32{.MASTER=1, .AMBIENT=1, .SFX=1, .MUSIC=0.75, .UI=1}
max_pcm_frames: u32

Recording :: layout.Recording
Cue :: layout.Cue

// The native replay runner inspects the first 32 bytes.
Voice :: struct {
    clip: Recording,
    gain, rate: f32,
    cursor: f64,
    loop: i32,
    bus: Bus,

    pos: [3]f32,
    radius: f32,
    filter: audio.Filter,
    page, slot: int,
}
Speaker :: struct {
    samples: [^]u8,
    stereo: bool,
    frames: u32,
    pos: [3]f32,
    gain, unit, radius: f32,
}

foreign import codec "footbag.o"
foreign codec {
    engine_decode_stereo :: proc "c" (p: [^]u8, n: u32, dst: [^][2]i16) -> u32 ---
}

voices: [PREVIEW + 1 + cfg.SOUND_LOOPS]Voice
pages: [len(voices)][BLOCK_FRAMES][2]i16
standalone_filter: audio.Filter
local_idx, room_idx, seed: u32

sound_level :: proc(db: f32) -> f32 { return audio.level(db) }

sound_reset :: proc() {
    master_gain = 1
    voices = {}
    local_idx, room_idx, seed = 0, 0, 0
}

// Changing a sample list must never change a bot's next decision.
random_sample :: proc() -> u32 {
    seed = seed * 1664525 + 1013904223
    return seed >> 8
}

sound_preview :: proc(id: u32) {
    play_cue(id, 0.5, 1, nil, true)
}

play_cue :: proc(id: u32, gain, rate: f32, pos: ^Vec, preview := false) -> ^Voice {
    if id >= len(cfg.sound_cues) { return nil }
    cue := &cfg.sound_cues[id]
    slot := PREVIEW
    if !preview {
        switch {
        case cue.loop != 0:
            slot += int(cue.loop)
        case pos != nil && cue.radius > 0:
            slot = LOCAL + int(room_idx % POSITIONAL)
            room_idx += 1
        case:
            slot = int(local_idx % LOCAL)
            local_idx += 1
        }
    }
    v := &voices[slot]
    sample := cue.first + random_sample() % cue.count
    t := f32(random_sample()) / 16777216
    v^ = {
        clip = cfg.recordings[sample], slot = slot,
        gain = cue.gain * gain,
        rate = clamp((cue.low + (cue.high - cue.low)*t) * rate, 0.25, 3),
        bus = cue.bus,
        loop = preview ? 0 : cue.loop,
    }
    if pos != nil { v.pos, v.radius = pos^, cue.radius }
    return v
}

// One QOA page per voice. The final page may contain fewer than 5120 pairs.
frame_at :: proc (h: fe.Host, v: ^Voice, at: u32) -> (audio.Stereo, bool) {
    if at >= v.clip.frames { return {}, false }
    block := at / BLOCK_FRAMES
    page := &pages[v.slot]
    if v.page != int(block)+1 {
        count := min(v.clip.frames - block*BLOCK_FRAMES, BLOCK_FRAMES)
        size := 40 + 16*((count + 19)/20)
        offset := v.clip.offset + block*PAGE_BYTES
        packed: [PAGE_BYTES]u8
        data, err := fe.read_at(h, "assets/sounds.bank", offset, packed[:size])
        if err != nil || len(data) != int(size) { return {}, false }
        if engine_decode_stereo(raw_data(data), size, raw_data(page[:])) != count { return {}, false }
        v.page = int(block)+1
    }
    pair := page[at % BLOCK_FRAMES]
    return audio.Stereo{f32(pair.x), f32(pair.y)} / 32768, true
}

// Silent tails advance without I/O. Interpolation crosses both page and loop seams.
next_sample :: proc (h: fe.Host, v: ^Voice, dst: ^audio.Stereo) -> bool {
    n := v.clip.frames
    if n == 0 || v.cursor >= f64(n) { return false }
    if dst != nil {
        i := u32(v.cursor)
        t := f32(v.cursor - f64(i))
        a, ok := frame_at(h, v, i)
        if !ok { return false }
        if t != 0 && (i+1 < n || v.loop != 0) {
            b, valid := frame_at(h, v, i+1 < n ? i+1 : 0)
            if !valid { return false }
            a += (b-a)*t
        }
        dst^ = a
    }
    v.cursor += f64(v.rate)
    if v.loop != 0 {
        for v.cursor >= f64(n) { v.cursor -= f64(n) }
    } else if v.cursor >= f64(n) {
        v.clip.frames = 0
    }
    return true
}

mix_voice :: proc (h: fe.Host, v: ^Voice, ear: ^audio.Listener, bus: f32,
                                 dst, dry: []audio.Stereo) {
    audible := len(dst)
    target: audio.Target
    if v.radius > 0 {
        target = audio.spatial(ear^, v.pos, v.gain, 10, v.radius)
        audible = audio.audible(&v.filter, target, len(dst))
    }
    count := 0
    for count < len(dst) && v.clip.frames != 0 {
        if !next_sample(h, v, count < audible ? &dry[count] : nil) {
            v.clip.frames = 0
            break
        }
        count += 1
    }
    samples := dry[:min(audible, count)]
    if v.radius > 0 {
        audio.mix_spatial(dst, samples, &v.filter, target, bus)
    } else {
        audio.mix_stereo(dst, samples, v.gain, bus)
    }
}

mix_speaker :: proc (s: ^Speaker, ear: ^audio.Listener, dst, dry: []audio.Stereo, speaker_filter: ^audio.Filter) {
    if s.frames == 0 {
        speaker_filter^ = {}
        return
    }
    target := audio.spatial(ear^, s.pos, s.gain, s.unit, s.radius)
    count := min(len(dst), int(s.frames))
    heard := min(count, audio.audible(speaker_filter, target, len(dst)))
    for i in 0..<heard {
        value, _ := le.get_f32(s.samples[i*(8 if s.stereo else 4):][:4], .Little)
        if !(value >= -1 && value <= 1) { value = 0 }
        dry[i] = {value, value}
    }
    audio.mix_spatial(dst, dry[:heard], speaker_filter, target, 1)
    s.frames -= u32(count)
    s.samples = s.samples[count*(8 if s.stereo else 4):]
    if count < len(dst) { speaker_filter^ = {} }
}

// Use the same solid faces as player movement, including live edits
// and sliding doors. Speaker gain ramps to zero in the spatial mixer.
audible_path :: proc(scene: ^Scene,eye,source: Vec,radius: f32) -> bool {
    delta := source-eye
    d := length(delta)
    if d >= radius { return false }
    if d <= 0.18 { return true }
    wall: Hit
    return !trace(scene,eye,delta*((d-0.12)/d),&wall,any_hit=true)
}

// The board and game use the same listener and the same 300 Hz clock.
frame_sound :: proc(h: fe.Host, r: draw.Ring, ticks: u32, cam: ^draw.Camera, storage: []u8) -> fe.Error {
    return mix_ticks(h,r,ticks,cam.pos,cam,nil,storage)
}

// Check both the unpublished PCM command and the two scratch blocks before
// moving a playhead. The staging area is idle once game_draw has returned.
mix_ticks :: proc(h: fe.Host, r: draw.Ring, ticks: u32, eye: Vec, cam: ^draw.Camera,
                  speaker: ^Speaker, storage: []u8) -> fe.Error {
    if ticks == 0 { return .None }
    if ticks > max_pcm_frames/160 { return .Overflow }
    frames := ticks*160
    bytes := 16 + frames*size_of(audio.Stereo)
    packet, _ := draw.tail(r)
    if bytes > u32(len(packet)) { return .Overflow }
    if len(storage) < int(frames)*2*size_of(audio.Stereo) { return .No_Memory }
    scratch: mem.Arena
    mem.arena_init(&scratch,storage)
    context.temp_allocator = mem.arena_allocator(&scratch)
    dst, mix_err := make([]audio.Stereo, int(frames), context.temp_allocator)
    if mix_err != nil { return .No_Memory }
    dry, dry_err := non_zero_make([]audio.Stereo, int(frames), context.temp_allocator)
    if dry_err != nil { return .No_Memory }

    right := Vec{sine(cam.yaw+HALF_PI),0,-sine(cam.yaw)}
    scale := sine(cam.pitch+HALF_PI)
    ear := audio.Listener{eye,right,{right.z*scale,sine(cam.pitch),-right.x*scale}}
    if !session.editing { voices[PREVIEW].clip.frames = 0 }
    for &v, i in voices {
        if v.clip.frames == 0 { continue }
        if i > PREVIEW && (session.editing || session.using_screen) { continue }
        mix_voice(h,&v,&ear,bus_gain[v.bus],dst,dry)
    }
    if speaker != nil {
        mix_speaker(speaker,&ear,dst,dry,&standalone_filter)
    } else {
        scene := live_scene()
        propagation := acoustics.ready && acoustics.room_id==room
        stride := len(dst)+4
        row_bytes := stride*size_of(f32)+len(dst)*size_of(audio.Stereo)
        capacity := propagation ? min(acoustics.count/4-1,(len(storage)-scratch.offset)/row_bytes) : 0
        rows,err := non_zero_make([]f32,capacity*stride,context.temp_allocator)
        results,err2 := non_zero_make([]audio.Stereo,capacity*len(dst),context.temp_allocator)
        if err != nil || err2 != nil || capacity == 0 { propagation = false }
        used := 0
        for ref in live_room.actors {
            a := actor_at(ref)
            if a.kind != .Board { continue }
            signal: Speaker
            panel_speaker(a,&signal)
            if propagation && signal.frames != 0 && a.flags & archive.PANEL_MONITOR != 0 {
                if length(signal.pos-eye) >= signal.radius {
                    boards[a.port].acoustic_gain = 0
                    continue
                }
                if used < capacity && spatial_monitor(&ear,&signal,u32(a.port),rows[used*stride:][:stride]) {
                    used += 1
                    if used == capacity {
                        mix_monitors(h,rows,results,dst,used)
                        used = 0
                    }
                    continue
                }
            }
            if signal.frames != 0 && !audible_path(&scene,eye,signal.pos,signal.radius) {
                // A worktop blocking the lower driver shouldn't mute the upper horn.
                if a.flags & archive.PANEL_MONITOR != 0 && audible_path(&scene,eye,signal.pos+Vec{0,0.57,0},signal.radius) {
                    signal.gain *= 0.55
                } else { signal.gain = 0 }
            }
            mix_speaker(&signal,&ear,dst,dry,&boards[a.port].filter)
        }
        if used > 0 { mix_monitors(h,rows,results,dst,used) }
    }

    p := raw_data(packet)
    put_word(p,0,48000)
    put_word(p,4,2)
    put_word(p,8,frames)
    put_word(p,12,0)
    if hooks.mix != nil { hooks.mix(dst) }
    for pair,i in dst {
        // Link both ears so transient protection preserves the stereo image.
        // Immediate attack, 80 ms release at the fixed 48 kHz mix rate.
        peak := max(abs(pair[0]),abs(pair[1])) * abs(volume)
        master_gain += (1-master_gain) / 3840
        if peak > 0.96 { master_gain = min(master_gain,0.96/peak) }
        for sample,j in pair {
            value := sample * volume * master_gain
            put_word(p,u32(16+8*i+4*j),transmute(u32)value)
        }
    }
    return draw.submit(r,.PCM,packet[:bytes])
}

// Both contact sounds and propagation read the same immutable material
// bounds until an edit or a room change invalidates them.
contact_rows: [][7]f32
contact_count: int
contact_revision: u32
contact_list: rawptr
material_bounds :: proc() -> ([][7]f32, bool) {
    if !in_document() || doc.list == nil {
        // A loose preview may occupy the slot after the packaged rooms.
        if room>=len(cfg.room_echo) { return nil,true }
        return cfg.room_echo[room],true
    }
    if contact_revision==acoustic_revision && contact_list==rawptr(doc.list) {
        return contact_rows[:contact_count],true
    }
    if !room_reserve(&contact_rows,u32(doc.list.count),0x7fff_ffff/28) { return nil,false }
    n := 0
    for it := doc.list.items; it != nil; it = it.next {
        obj := it.value
        terrain:=kind_of(obj)=="terrain"
        if !terrain && kind_of(obj) != "box" { continue }
        if kv.text(kv.get(obj,"csg"))=="sub" { continue }
        key:=kv.text(kv.get(obj,"mat"))
        id:f32
        for pair,i in cfg.acoustic_keys {
            if key!="" && (key==pair[0] || key==pair[1]) { id=f32(i+1);break }
        }
        if id==0 { continue }
        lo, hi: Vec
        if !object_box(obj,&lo,&hi) { continue }
        if terrain { id = -id }
        contact_rows[n] = {lo.x,lo.y,lo.z,hi.x,hi.y,hi.z,id}
        n += 1
    }
    contact_revision,contact_list,contact_count=acoustic_revision,rawptr(doc.list),n
    return contact_rows[:n], true
}

surface_id :: proc(boxes: [][7]f32, point: Vec) -> f32 {
    tolerance := Vec{0.01,0.01,0.01}
    // Negative slots denote terrain volumes. Solid contacts take priority.
    ground:f32
    for b in boxes {
        if intersects({b[0],b[1],b[2]},{b[3],b[4],b[5]},point-tolerance,point+tolerance) {
            if b[6]>0 { return b[6] }
            ground=-b[6]
        }
    }
    return ground
}

stride_surface :: proc(p:Vec) -> [2]f32 {
    boxes,ok:=material_bounds()
    if !ok { return {1,1} }
    return cfg.stride_response[int(surface_id(boxes,p))]
}

acoustic_revision: u32
Acoustic_State :: struct {
    ready: bool,
    lo,hi: Vec,
    room_id,revision,uploads,faces: u32,
    refresh,count: int,
    poses: [256]f32,
    triangles: [][10]f32,
    published: u32,
}
acoustics: Acoustic_State

upload_acoustics :: proc(h:fe.Host,scene:^Scene,eye:Vec) -> bool {
    boxes, ok := material_bounds()
    if !ok { return false }
    batch:[251]f32
    if !fe.acoustic_scene(h,batch[:1]) { return false }
    for &response in cfg.acoustic_palette {
        batch[0]=4
        copy(batch[1:8],response[:])
        if !fe.acoustic_scene(h,batch[:8]) { return false }
    }
    batch[0] = 1
    used := 1
    // Include the entire listener-to-source corridor, with margin for movement.
    lo,hi := eye,eye
    for ref in live_room.actors {
        a := actor_at(ref)
        if a.kind != .Board || a.flags & archive.PANEL_MONITOR == 0 { continue }
        p := rack_center(a)+a.axis*0.21
        if length(p-eye) >= MONITOR_RANGE { continue }
        for i in 0..<3 { lo[i]=min(lo[i],p[i]); hi[i]=max(hi[i],p[i]) }
    }
    q := query(scene,lo,hi,72)
    q.lo,q.hi = lo-Vec{72,72,72},hi+Vec{72,72,72}
    g:=&acoustics
    // Filter once per scene instead of testing distant materials on every face.
    nearby,err:=non_zero_make([][7]f32,len(boxes),context.temp_allocator)
    if err==nil {
        n:=0
        margin:=Vec{0.01,0.01,0.01}
        for box in boxes {
            if intersects(q.lo-margin,q.hi+margin,{box[0],box[1],box[2]},{box[3],box[4],box[5]}) {
                nearby[n]=box
                n+=1
            }
        }
        boxes=nearby[:n]
    }
    g.lo,g.hi=q.lo,q.hi
    g.uploads+=1
    g.faces=0
    // Acoustic rays need the authored heights, not collision subdivisions.
    q.fixed_only,q.base_terrain = true,true
    for faces in next_batch(&q) {
        for &f in faces {
            if f.inactive || !intersects(q.lo,q.hi,f.lo,f.hi) { continue }
            area := linalg.cross(f.b-f.a,f.c-f.a)
            if dot(area,area)<1e-12 { continue }
            b,c := f.b,f.c
            if dot(area,f.n)<0 { b,c = c,b }
            v := batch[used:][:10]
            copy(v[:3],f.a[:])
            copy(v[3:6],b[:])
            copy(v[6:9],c[:])
            v[9] = surface_id(boxes,(f.a+b+c)/3)
            g.faces+=1
            if show_acoustics {
                old:=g.triangles
                if !room_reserve(&g.triangles,g.faces,0x7fff_ffff/40) { return false }
                if len(old)<int(g.faces) { copy(g.triangles,old) }
                copy(g.triangles[g.faces-1][:],v)
            }
            used+=10
            if used==len(batch) {
                if !fe.acoustic_scene(h,batch[:]) { return false }
                used=1
            }
        }
    }
    return used==1 || fe.acoustic_scene(h,batch[:used])
}

MONITOR_RANGE :: 512.0

// The game owns geometry and pose submission. The audio pull only consumes
// the published scene, even when several quanta are requested per frame.
prepare_acoustics :: proc(h:fe.Host,eye:Vec,ticks:u32,yaw:f32) {
    g:=&acoustics
    g.refresh-=int(ticks*160)
    if g.refresh>0 && g.room_id==room && g.revision==acoustic_revision { return }
    g.refresh=2400
    packet:[256]f32
    packet[0] = 2
    packet[1],packet[2],packet[3] = eye.x,eye.y,eye.z
    n := 4
    for ref in live_room.actors {
        a := actor_at(ref)
        if a.kind!=.Board || a.flags & archive.PANEL_MONITOR==0 || length(rack_center(a)+a.axis*0.21-eye)>=MONITOR_RANGE { continue }
        if n+4>len(packet) { g.ready=false; return }
        p := rack_center(a)+a.axis*0.21
        packet[n] = f32(a.port)
        copy(packet[n+1:n+4],p[:])
        n+=4
    }
    if n==4 { g.ready=false; return }
    rebuild:=!g.ready || g.count!=n || g.room_id!=room || g.revision!=acoustic_revision
    for j:=0;j<n;j+=4 {
        if j>0 && packet[j]!=g.poses[j] { rebuild=true }
        for k in 1..=3 {
            p:=packet[j+k]
            if p<g.lo[k-1]+16 || p>g.hi[k-1]-16 { rebuild=true }
        }
    }
    g.poses=packet
    if rebuild {
        g.ready=false
        g.room_id,g.revision,g.count=room,acoustic_revision,n
        scene:=live_scene()
        scratch:mem.Arena
        mem.arena_init(&scratch,upload[:])
        context.temp_allocator=mem.arena_allocator(&scratch)
        if !upload_acoustics(h,&scene,eye) { return }
    }
    axis:=[4]f32{3,sine(yaw+HALF_PI),0,-sine(yaw)}
    g.ready=fe.acoustic_scene(h,axis[:]) && fe.acoustic_scene(h,packet[:n])
}

spatial_monitor :: proc(ear: ^audio.Listener, s: ^Speaker, id: u32, request: []f32) -> bool {
    amp := &boards[id].acoustic_gain
    boards[id].acoustic_peak=0
    d := s.pos-ear.eye
    distance := length(d)
    if distance < 0.001 || int(s.frames) < len(request)-4 { return false }
    n := d/distance
    dir := Vec{dot(n,ear.right),dot(n,linalg.cross(ear.right,ear.front)),-dot(n,ear.front)}
    gain := min(1.2,s.gain*s.unit/distance)*(1-distance/s.radius)
    gain *= 0.5
    for &sample,i in request[4:] {
        x,_ := le.get_f32(s.samples[i*(8 if s.stereo else 4):][:4],.Little)
        if !(x >= -1 && x <= 1) { x = 0 }
        amp^ += (gain-amp^)*0.005
        sample = x*amp^
        boards[id].acoustic_peak=max(boards[id].acoustic_peak,abs(sample))
    }
    request[0] = transmute(f32)id
    copy(request[1:4],dir[:])
    return true
}

mix_monitors :: proc(h: fe.Host, rows: []f32, results,dst: []audio.Stereo, used: int) {
    stride := len(dst)+4
    stereo := results[:used*len(dst)]
    ok := fe.binaural_batch(h,rows[:used*stride],stereo)
    for i in 0..<used {
        pair := stereo[i*len(dst):][:len(dst)]
        row := rows[i*stride:][:stride]
        if !ok && !fe.binaural_batch(h,row,pair) {
            for x,j in row[4:] { dst[j] += audio.Stereo{x,x} }
            continue
        }
        for frame,j in pair { dst[j] += frame }
    }
}

// The debug view consumes exactly the material IDs and wound triangles
// submitted to the device. No room meshes or player collision proxies.
show_acoustics: bool
ACOUSTIC_SURFACES :: 126
ACOUSTIC_EMITTER :: 127
acoustic_vertices: []draw.Vertex
acoustic_indices: []u32

acoustic_mesh :: proc(r:draw.Ring) -> bool {
    g:=&acoustics
    if g.faces==0 || g.published==g.uploads { return true }
    // One inset triangle and three border strips per face.
    if !room_reserve(&acoustic_vertices,g.faces*6,0x7fffffff/36) ||
       !room_reserve(&acoustic_indices,g.faces*21,0x7fffffff/4) { return false }
    for t,i in g.triangles[:g.faces] {
        p:=[3]Vec{{t[0],t[1],t[2]},{t[3],t[4],t[5]},{t[6],t[7],t[8]}}
        center:=(p[0]+p[1]+p[2])/3
        n:=normal(linalg.cross(p[1]-p[0],p[2]-p[0]))
        m:=cfg.acoustic_palette[int(t[9])]
        color:=rgb({0.25+m[0]*0.7,0.32+m[1]*0.6,0.45+m[2]*0.5})
        base:=u32(i*6)
        for v,j in p {
            inset:=min(f32(0.12),0.045/max(0.001,length(center-v)))
            acoustic_vertices[6*i+j]={v,n,{},0xff201913}
            acoustic_vertices[6*i+j+3]={v+(center-v)*inset,n,{},color}
        }
        order:=[21]u32{3,4,5,0,1,4,0,4,3,1,2,5,1,5,4,2,0,3,2,3,5}
        for index,j in order { acoustic_indices[i*21+j]=base+index }
    }
    if draw.mesh(r,ACOUSTIC_SURFACES,acoustic_vertices[:g.faces*6],acoustic_indices[:g.faces*21])!=.None { return false }
    pts:=[6]Vec{{1,0,0},{0,0,1},{-1,0,0},{0,0,-1},{0,1,0},{0,-1,0}}
    marker:[6]draw.Vertex
    for v,i in pts { marker[i]={v,v,{},0xffffffff} }
    idx:=[24]u32{4,1,0,4,2,1,4,3,2,4,0,3,5,0,1,5,1,2,5,2,3,5,3,0}
    if draw.mesh(r,ACOUSTIC_EMITTER,marker[:],idx[:])!=.None { return false }
    g.published=g.uploads
    return true
}

draw_acoustics :: proc(r:draw.Ring,cam:^draw.Camera) -> bool {
    g:=&acoustics
    if draw.camera(r,cam)!=.None || draw.ui(r,.Relative_Pointer,f32(int(session.looking)))!=.None { return false }
    if !g.ready || g.faces==0 { return true }
    if !acoustic_mesh(r) { return false }
    batch,ok:=draw.begin(r,ACOUSTIC_SURFACES,1,0,{})
    if !ok { return false }
    draw.push(&batch,draw.instance({}))
    if draw.finish(&batch)!=.None { return false }
    // Fixed points mark source origins. Meter height is -80 to 0 dBFS.
    speakers,valid:=draw.begin(r,ACOUSTIC_EMITTER,u32(g.count/4-1)*2,0,{})
    if !valid { return false }
    for j:=4;j<g.count;j+=4 {
        pos:=Vec{g.poses[j+1],g.poses[j+2],g.poses[j+3]}
        peak:=boards[u32(g.poses[j])].acoustic_peak
        power:=clamp(1+math.log10(max(f32(0.0001),peak))/4,0,1)
        draw.push(&speakers,draw.instance(pos,0.29,0xff54bfff))
        bar:=draw.instance(pos+Vec{0,0.32+power,0},0.13,0xff93ff69)
        bar.scale.y=max(0.01,power)
        draw.push(&speakers,bar)
    }
    return draw.finish(&speakers)==.None
}
