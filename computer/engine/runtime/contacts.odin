// Indexed room contacts and live brush cuts feed the same world-space faces.
package simulation

import "engine:archive"
import le "core:encoding/endian"

Contact_Table :: struct {
    points, indices: [^]u8,
    stride: u32,
}

contact_index :: proc(t: ^Contact_Table, i: u32) -> u32 {
    if t.stride == 2 {
        v, _ := le.get_u16(t.indices[i*2:i*2+2], .Little)
        return u32(v)
    }
    return word_at(t.indices, i*4)
}

point_count :: proc(t: ^Contact_Table) -> u32 {
    return u32((uintptr(t.indices)-uintptr(t.points))/12)
}

same_indices :: proc(t: ^Contact_Table, count: u32, diff: ^Changes) -> bool {
    return count == face_count && point_count(t) == point_count(&canonical) &&
           borrowed(diff,t.indices,canonical.indices,count*4*t.stride)
}

contacts_valid :: proc(out: ^Contact_Table, src: []u8, count: u32, diff: ^Changes) -> bool {
    left := u32(len(src))
    data := raw_data(src)
    if left < 4 { return false }
    points := word_at(data)
    if points > (left-4)/12 { return false }
    stride := archive.contact_stride(points)
    offset := 4+points*12
    if u64(left-offset) != u64(count)*4*u64(stride) { return false }
    t := Contact_Table{data[4:], data[offset:], stride}
    if !same_indices(&t,count,diff) {
        for i in 0..<count*4 {
            if contact_index(&t, i) >= points { return false }
        }
    }
    out^ = t
    return true
}

contact_point :: proc(t: ^Contact_Table, face, corner: u32) -> Vec {
    return vec_at(t.points, 12*contact_index(t, face*4+corner))
}

// Each group of dictionary slots remembers the faces that can read it.
// Build this reverse index only on publication, after validating every ID.
CONTACT_GROUP :: 32
index_contacts :: proc(pages: []Span, t: ^Contact_Table, count: u32) {
    n := (point_count(t)+CONTACT_GROUP-1)/CONTACT_GROUP
    if n > u32(len(pages)) { return }
    for &page in pages[:n] { page = {count,0} }
    for i in 0..<count*4 {
        page := &pages[contact_index(t,i)/CONTACT_GROUP]
        page.start = min(page.start,i/4)
        page.end = i/4+1
    }
}

// Unchanged topology means a point or normal can only affect faces
// referencing its index. Undo old poses before updating the actor slots.
// Only a topology change needs the caller to rebuild all faces.
refresh_contacts :: proc(t: ^Contact_Table, diff: ^Changes, count:u32, pages: []Span) -> u32 {
    if count == 0 || !same_indices(t,count,diff) {
        index_contacts(pages,t,count)
        return count
    }
    start := u32(uintptr(t.points)-uintptr(diff.dst))
    end := start+point_count(t)*12
    first,last := point_count(t),u32(0)
    for s in diff.spans[:diff.count] {
        if s.start >= end { break }
        if s.end <= start { continue }
        first = min(first,(max(s.start,start)-start)/12)
        last = max(last,(min(s.end,end)-start+11)/12)
    }
    for ref in live_room.actors {
        a := actor_at(ref)
        if a.kind == .Follow || a.gone || a.offset != (Vec{}) {
            place_faces(faces,t,a.first,a.count,{},false)
        }
    }
    if first < last {
        lo,hi := u32(0),count
        if point_count(t) <= u32(len(pages))*CONTACT_GROUP {
            lo,hi = count,0
            for page in pages[first/CONTACT_GROUP:(last-1)/CONTACT_GROUP+1] {
                lo,hi = min(lo,page.start),max(hi,page.end)
            }
        }
        for i in lo..<hi {
            for j in 0..<4 {
                index := contact_index(t,i*4+u32(j))
                if index >= first && index < last {
                    place_faces(faces,t,i,1,{},false)
                    break
                }
            }
        }
    }
    return 0
}

// Always rebuild from canonical points so a moving platform cannot drift.
place_faces :: proc(faces: [^]Face, table: ^Contact_Table, first, count: u32, offset: Vec, gone: bool) {
    for i in first..<first+count {
        f := &faces[i]
        if gone {
            f.inactive = true
            continue
        }
        f.a = contact_point(table, i, 0)+offset
        f.b = contact_point(table, i, 1)+offset
        f.c = contact_point(table, i, 2)+offset
        f.n = contact_point(table, i, 3)
        face_bounds(f)
    }
}

cut_faces :: proc(out: [^]Face, data: []u8) -> u32 {
    count := u32(len(data)/48)
    for i in 0..<count {
        p := raw_data(data[48*i:])
        f := &out[i]
        f.a, f.b, f.c, f.n = vec_at(p), vec_at(p,12), vec_at(p,24), vec_at(p,36)
        face_bounds(f)
    }
    return count
}
