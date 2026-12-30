// During a live revision both packet banks are valid. Compare only the
// stored source bytes. A generated mesh can be much larger than its recipe.
package simulation

import le "core:encoding/endian"

// The generic SIMD byte comparison gets scalarized on baseline wasm32.
// Compare whole unaligned words, then the tail, without reading padding.
same_packet :: proc(a, b: [^]u8, n: u32) -> bool {
    i := u32(0)
    for ; n-i >= 8; i += 8 {
        x, _ := le.get_u64(a[i:i+8], .Little)
        y, _ := le.get_u64(b[i:i+8], .Little)
        if x != y { return false }
    }
    return string(a[i:n]) == string(b[i:n])
}

same_field :: proc(a,b: ^Height_Field, changes: ^Changes) -> bool {
    if a.id != b.id || a.nx != b.nx || a.nz != b.nz || a.scale != b.scale { return false }
    spans := changed_records(a.x,b.x,field_data_bytes(a),1,changes)
    for {
        first,end,ok := next_records(&spans)
        if !ok { break }
        if !same_packet(a.x[first:],b.x[first:],end-first) { return false }
    }
    return true
}

// A draped road is clipped against X/Z only. A shadow can change
// palette indices without changing either the road or its supporting heights.
same_axes :: proc(a,b: ^Height_Field) -> bool {
    return a.nx == b.nx && a.nz == b.nz &&
           same_packet(a.x,b.x,4*(a.nx+a.nz+2))
}

same_heights :: proc(a,b: ^Height_Field, changes: ^Changes) -> bool {
    if !same_axes(a,b) { return false }
    spans := changed_samples(a,b,changes)
    for {
        first,end,ok := next_records(&spans)
        if !ok { break }
        for i in first..<end {
            if word_at(a.samples,i*FIELD_SAMPLE) != word_at(b.samples,i*FIELD_SAMPLE) { return false }
        }
    }
    return true
}

same_tint :: proc(a,b: [^]u8, i,j: u32) -> bool {
    return same_packet(a[4+8*i:], b[4+8*j:], 8)
}

// One journal per installed room. Adjacent changed vertices share an
// upload. On exhaustion a wider range or a full upload is always valid.
vertex_runs: [JOURNAL_SPANS]Span

mark_vertex :: proc(m: ^Mesh, used: ^int, i: u32) {
    if m.updates.end != 0 {
        last := &vertex_runs[m.updates.end-1]
        if last.end >= i || used^ == len(vertex_runs) {
            last.end = max(last.end,i+1)
            return
        }
    }
    if used^ == len(vertex_runs) { return }
    vertex_runs[used^] = {i,i+1}
    if m.updates.end == 0 { m.updates.start = u32(used^) }
    used^ += 1
    m.updates.end = u32(used^)
}

changed_vertices :: proc(m, old: ^Mesh, changes: ^Changes, used: ^int) {
    // A retained workpiece may already have a completely different
    // topology from its baked blank. A relocated slot needs a full write.
    if mutable_stock(m.owner) || mutable_stock(old.owner) { return }
    if m.n != old.n || m.sweep != 0 || old.sweep != 0 || m.field != 0 || old.field != 0 ||
       m.deltas != 0 || old.deltas != 0 || m.owner>>16 == COPPER || old.owner>>16 == COPPER ||
       m.owner == PORTAL_MESH || old.owner == PORTAL_MESH || m.n < 12 ||
       !same_packet(m.packet,old.packet,12) { return }
    nv, ni := word_at(m.packet,4), word_at(m.packet,8)
    first := 12+36*nv
    a,b := m.packet[first:],old.packet[first:]
    if !borrowed(changes,a,b,4*ni) && !same_packet(a,b,4*ni) { return }
    spans := changed_records(m.packet[12:],old.packet[12:],nv,36,changes)
    for {
        lo,hi,ok := next_records(&spans)
        if !ok { break }
        for i in lo..<hi {
            at := 12+36*i
            if !same_packet(m.packet[at:],old.packet[at:],36) { mark_vertex(m,used,i) }
        }
    }
}

// Terrain stays resident on the device. A paint edit touches the same
// sample in both strips that share a seam. Height changes affect normals.
refresh_strip :: proc(m: ^Mesh,a,b: ^Height_Field,p,q: [^]u8, diff: ^Changes, used: ^int) -> bool {
    start, rows := word_at(m.packet,4),word_at(m.packet,8)
    first, end := (a.nx+1)*start,(a.nx+1)*(start+rows+1)
    spans := changed_samples(a,b,diff)
    dirty := false
    for {
        lo,hi,ok := next_records(&spans)
        if !ok { break }
        lo, hi = max(lo,first), min(hi,end)
        if lo >= hi { continue }
        for i in lo..<hi {
            u,v := a.samples[i*FIELD_SAMPLE:], b.samples[i*FIELD_SAMPLE:]
            if same_packet(u[8:],v[8:],6) && same_tint(p,q,word_at(u,4),word_at(v,4)) { continue }
            mark_vertex(m,used,i-first)
            dirty = true
        }
    }
    return dirty
}

// Both inputs are already validated. Compare the actual palette entries
// referenced by the road, even when first-use ordering changed.
same_road :: proc(a,b: ^Mesh, p,q: [^]u8) -> bool {
    if !same_packet(a.packet,b.packet,12) { return false }
    for at := u32(0); at < a.sweep; {
        u,v := a.packet[12+at:], b.packet[12+at:]
        if a.field != 0 {
            if !same_packet(u,v,20) || !same_tint(p,q,word_at(u,20),word_at(v,20)) { return false }
            n := 20*(word_at(u)+1)
            if !same_packet(u[24:],v[24:],n) { return false }
            at += 24+n
        } else {
            if !same_packet(u,v,SWEEP_HEADER) { return false }
            r,s := read_run(u),read_run(v)
            for i in 0..=r.n {
                x,y := r.rows[i*r.stride:],s.rows[i*s.stride:]
                pos := r.stride-4*r.sides
                if !same_packet(x,y,pos) { return false }
                for j in 0..<r.sides {
                    if !same_tint(p,q,word_at(x,pos+4*j),word_at(y,pos+4*j)) { return false }
                }
            }
            at += run_size(r)
        }
    }
    return true
}

same_mesh :: proc(a,b: ^Mesh, p,q: [^]u8, same_palette: bool, changes: ^Changes) -> bool {
    if mutable_stock(a.owner) || mutable_stock(b.owner) { return false }
    if (a.owner == PORTAL_MESH) != (b.owner == PORTAL_MESH) ||
       layer_texture(a.tex) != layer_texture(b.tex) || a.program != b.program ||
       a.field != b.field || a.sweep != b.sweep || a.n != b.n { return false }
    if a.sweep != 0 && !same_palette { return same_road(a,b,p,q) }
    n := a.sweep != 0 ? 12+a.sweep : a.field != 0 ? 12 : a.n
    return (a.deltas == 0 && b.deltas == 0 && borrowed(changes,a.packet,b.packet,n)) ||
           same_packet(a.packet, b.packet, n)
}

BINDINGS_ONLY :: 2

same_chart_samples :: proc(a,b: ^Mesh) -> bool {
    if b.image_dirty != 0 || !mapped(a) || !mapped(b) || a.image_bytes != b.image_bytes { return false }
    p,q := a.packet[a.n:a.n+a.image_bytes], b.packet[b.n:b.n+b.image_bytes]
    for len(p)>0 {
        x,ok := read_chart(&p)
        y,valid := read_chart(&q)
        if !ok || !valid || x.w!=y.w || x.h!=y.h || !same_packet(x.pixels,y.pixels,8*x.w*x.h) { return false }
    }
    return len(q)==0
}

same_ink :: proc(a,b: ^Mesh) -> bool {
    if b.image_dirty != 0 || a.tex != b.tex || a.image_bytes != b.image_bytes { return false }
    return same_packet(a.packet[a.n:], b.packet[b.n:], a.image_bytes)
}

install_geometry :: proc(next: ^Room_View, incoming: []Mesh, land: []Height_Field,
                         revise, returning: bool, changes: ^Changes = nil) {
    v := &live_room
    palette := next.palette
    modified, moved := pool.modified, pool.moved
    lighting := false
    if revise {
        colors := word_at(palette)
        n := 4+8*colors
        lighting = v.palette == nil || colors != word_at(v.palette) ||
                   !same_packet(palette, v.palette, n)
        for &g,i in land {
            modified[i] = i >= len(v.land) || !same_field(&g,&v.land[i],changes)
            moved[i] = i >= len(v.land) || (modified[i] && !same_heights(&g,&v.land[i],changes))
        }
    }

    used: int
    sets: u32
    for mesh,i in incoming {
        m := mesh
        if revise { update_light(&m,next.actors) }
        if returning { m.alpha = 256 } // The retained packet may still have the old lamp tint.
        if m.sweep != 0 && m.field == 0 {
            next.sweeps[sets] = {m.packet[12:],m.sweep}
            sets += 1
        }

        if revise && i < len(v.meshes) {
            next.dirty[i] = v.dirty[i]
            old := &v.meshes[i]
            if m.field != 0 && m.sweep == 0 { m.clip = old.clip }
            // Moving a print need only replace its vertices. A second
            // revision must also preserve any upload still in flight.
            if m.image_bytes != 0 && same_ink(&m,old) {
                m.image_dirty,m.rad_id,m.rad_rows = 0,old.rad_id,old.rad_rows
            }
            if m.image_dirty!=0 && same_chart_samples(&m,old) {
                m.image_dirty,m.rad_id = BINDINGS_ONLY,old.rad_id
            }
            dirty := !same_mesh(&m,old,palette,v.palette,!lighting,changes)
            if dirty && next.dirty[i] == 0 { changed_vertices(&m,old,changes,&used) }
            if !dirty && m.field != 0 {
                k := m.field-1
                if m.sweep != 0 { dirty = moved[k] }
                else if moved[k] || land[k].level != v.land[k].level || land[k].scale != v.land[k].scale { dirty = true }
                else {
                    if modified[k] || lighting {
                        dirty = refresh_strip(&m,&land[k],&v.land[k],palette,v.palette,
                                              lighting ? nil : changes,&used)
                    }
                }
            }
            if next.dirty[i] != 0 || m.clip.active { m.updates = {} }
            if dirty { next.dirty[i] = 1 }
        } else {
            next.dirty[i] = 1
        }
        next.meshes[i] = m
    }
    next.sweeps = next.sweeps[:sets]
}
