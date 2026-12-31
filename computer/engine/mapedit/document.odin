// Source spans live in the editor. All borrowed strings and slices expire together
// when the caller reuses the source or its arena.
package mapedit

import "../../core/kv3/literal"
import kv "computer:kv3"
import "engine:mapdata"

Vec :: [3]f32

Brush :: struct {
    item: ^kv.Item,
    id, parent: u32,
    kind, material: string,
    subtract: bool,
    pickable, bounded, path, bag: bool,
    yaw: f32,
    points: []Vec,
    pos, rot, lo, hi: Vec,
    box: bool,
    layers: []Layer,
    finishes: []string,
    profile: ^Profile,
    rack: ^[2]Vec,
    strokes: []Stroke,
}

Fixture :: struct {
    id: u32,
    spec: mapdata.Light,
}

Index :: struct {
    bytes: int,
    list: ^kv.Value,
    brushes: []Brush,
    fixtures: []Fixture,
    slots: []u32,
    entities: []string,
    connections: []Connection,
}

@(private)
slot :: proc(index: Index, id:u32) -> int {
    k := int((id*2654435761) % u32(len(index.slots)))
    for index.slots[k] != 0 && index.brushes[index.slots[k]-1].id != id {
        k += 1
        if k == len(index.slots) { k = 0 }
    }
    return k
}

find :: proc(index: Index, id:u32) -> ^Brush {
    if id==0 || len(index.slots)==0 { return nil }
    i := index.slots[slot(index,id)]
    return nil if i==0 else &index.brushes[i-1]
}

@(private)
field :: proc(obj:^kv.Value, key:string) -> mapdata.Atom {
    v := kv.get(obj,key)
    if v == nil { return nil }
    #partial switch v.kind {
    case .Bool: return bool(v.boolean)
    case .Int: return i64(kv.number(v))
    case .Float: return kv.number(v)
    case .String:
        if key=="color" {
            if rgba,ok:=literal.hex_color(kv.text(v)); ok { return rgba }
        }
        return kv.text(v)
    case .Color: return v.vec
    }
    return mapdata.Invalid{}
}

// A coordinate-only commit keeps the same IDs and field ownership.
refresh :: proc(b: ^Brush) {
    obj := b.item.value
    b.rot = kv.point(kv.get(obj,"rot"))
    pos, ok := kv.try_point(kv.get(obj,"pos"))
    b.pos = pos
    lo,a := kv.try_point(kv.get(obj,"min"))
    hi,z := kv.try_point(kv.get(obj,"max"))
    b.bounded = a && z
    b.box = b.bounded || ok || len(b.points)>0
    b.pickable = kv.get(obj,"pick_half") != nil
    if len(b.points)>0 {
        b.lo,b.hi=b.points[0],b.points[0]
        for p in b.points[1:] {
            for i in 0..<3 { b.lo[i]=min(b.lo[i],p[i]); b.hi[i]=max(b.hi[i],p[i]) }
        }
        for i in 0..<3 { if b.lo[i]==b.hi[i] { b.lo[i]-=0.1; b.hi[i]+=0.1 } }
    } else if a && z {
        b.lo,b.hi = lo,hi
    } else {
        half := kv.point(kv.get(obj,"pick_half"),{0.25,0.25,0.25})
        b.lo,b.hi = pos-half,pos+half
    }
}

@(private)
take :: proc(rest: ^[]byte, count: int, $T: typeid) -> []T {
    if count == 0 { return nil }
    pad := int(-uintptr(raw_data(rest^)) & (align_of(T)-1))
    if pad>len(rest^) || count > (len(rest^)-pad)/size_of(T) { return nil }
    rows := (cast([^]T)raw_data(rest^[pad:]))[:count]
    rest^ = rest^[pad+count*size_of(T):]
    return rows
}

index_brushes :: proc(root: ^kv.Value, rest: []byte, overflow: ^bool) -> (Index,bool) {
    mem := rest
    list:=kv.get(root,"brushes")
    if list==nil || list.kind!=.Array || list.count>0x3fff_ffff { return {},false }
    n := int(list.count)
    idx := Index{list=list,brushes=take(&mem,n,Brush), slots=take(&mem,n*2,u32)}
    if len(idx.brushes)!=n || len(idx.slots)!=2*n { overflow^=true; return {},false }
    if defs:=kv.get(root,"entity_defs"); defs!=nil {
        if defs.kind!=.Object { return {},false }
        idx.entities=take(&mem,int(defs.count),string)
        if len(idx.entities)!=int(defs.count) { overflow^=true;return {},false }
        f:=defs.fields
        for &name in idx.entities { name=kv.view(f.key); f=f.next }
    }
    for &s in idx.slots { s=0 }
    it := list.items
    count := 0
    slot_id:u32
    for &b,i in idx.brushes {
        if it==nil || it.value.kind!=.Object { return {},false }
        v := it.value
        b = {item=it, id=kv.unsigned(kv.get(v,"id")), parent=kv.unsigned(kv.get(v,"move_with")),
             kind=kv.text(kv.get(v,"kind")), material=kv.text(kv.get(v,"mat")),
             subtract=kv.text(kv.get(v,"csg"))=="sub"}
        if b.id==0 || b.kind=="" { return {},false }
        k:=slot(idx,b.id)
        if idx.slots[k]!=0 { return {},false }
        idx.slots[k]=u32(i+1)
        if offsets:=kv.get(v,"rack_offsets"); offsets!=nil {
            if offsets.kind!=.Array || offsets.count!=2 { return {},false }
            rack:=take(&mem,1,[2]Vec)
            if len(rack)==0 { overflow^=true; return {},false }
            b.rack=&rack[0]
            b.rack^={kv.point(offsets.items.value),kv.point(offsets.items.next.value)}
        }
        if b.kind=="spawn" {
            b.bag=kv.text(kv.get(v,"role"))=="bag"
            b.yaw=f32(kv.number(kv.get(v,"yaw"),180+90*kv.number(kv.get(v,"dir"))))
        }
        b.path=kv.get(v,"pts")!=nil
        points,pt,ok:=array(v,"pts" if b.path else "verts",&mem,overflow,Vec)
        if !ok { return {},false }
        for &point in points {
            point,ok=kv.try_point(pt.value)
            if !ok { return {},false }
            pt=pt.next
        }
        b.points=points
        refresh(&b)
        if !coating(&b,&mem,overflow,&slot_id) { return {},false }
        if b.kind=="light" { count+=1 }
        it=it.next
    }
    idx.fixtures=take(&mem,count,Fixture)
    if len(idx.fixtures)!=count { overflow^=true; return {},false }
    j:=0
    for &b in idx.brushes {
        if b.kind!="light" { continue }
        spec,err:=mapdata.read_light(b.item.value,field)
        if err!="" { return {},false }
        idx.fixtures[j]={b.id,spec}
        j+=1
    }
    valid:bool
    idx.connections,valid=connections(root,&mem,overflow)
    if !valid { return {},false }
    idx.bytes=len(rest)-len(mem)
    return idx,true
}
