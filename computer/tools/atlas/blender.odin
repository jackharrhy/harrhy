package main

import "core:encoding/json"
import "core:fmt"
import "core:math"
import "core:mem"
import "core:os"
import s "shared:site"

Primitive :: struct {
    material, indices: int,
    attributes: struct { POSITION:int },
}
Accessor :: struct {
    bufferView, componentType, count: int,
    kind: string `json:"type"`,
    min: []f32 `json:",omitempty"`,
    max: []f32 `json:",omitempty"`,
}
GLTF :: struct {
    asset: struct {version, generator, copyright:string},
    scene: int,
    scenes: [1]struct {nodes:[dynamic]int},
    nodes: [dynamic]struct {
        name:string,
        mesh:int,
        extras:struct {layer,source,featureId:string, storey,datum:f32},
    },
    meshes: [dynamic]struct {name:string, primitives:[dynamic]Primitive},
    materials: [dynamic]struct {
        name:string,
        pbrMetallicRoughness:struct {baseColorFactor:[4]f64, metallicFactor,roughnessFactor:f64},
    },
    buffers: [1]struct {byteLength:int},
    bufferViews: [dynamic]struct {buffer,byteOffset,byteLength,target:int},
    accessors: [dynamic]Accessor,
}
Blender :: struct {
    doc:GLTF,
    rows:[]s.Feature,
    slots:[len(finishes)]int,
    bytes:[dynamic]byte,
}

init_blender :: proc(b:^Blender,rows:[]s.Feature,palette:[len(finishes)]Preview,sources:string) {
    b.rows=rows
    b.doc.asset={"2.0","Harrhy Atlas",sources}
    slots:=make(map[string]int)
    defer delete(slots)
    for p,i in palette {
        slot,found:=slots[p.name]
        if !found {
            slot=len(b.doc.materials)
            slots[p.name]=slot
            color:=[4]f64{0,0,0,1}
            for v,k in p.tint {
                color[k]=v<=0.04045 ? v/12.92 : math.pow((v+0.055)/1.055,2.4)
            }
            append(&b.doc.materials,{p.name,{color,p.metallic,p.roughness}})
        }
        b.slots[i]=slot
    }
}

store_buffer :: proc(b:^Blender,data:[]byte,a:Accessor) -> int {
    id:=len(b.doc.accessors)
    view:=a
    view.bufferView=id
    append(&b.doc.bufferViews,{0,len(b.bytes),len(data),a.kind=="VEC3"?34962:34963})
    append(&b.doc.accessors,view)
    append(&b.bytes,..data)
    return id
}

add_mesh :: proc(b:^Blender,m:s.Mesh,id:int,group:string) {
    // Survey coordinates are east, north, elevation. glTF is Y-up.
    vertices:=make([][3]f32,len(m.v))
    defer delete(vertices)
    lo,hi:=make([]f32,3),make([]f32,3)
    for v,i in m.v {
        vertices[i]={v.x,v.z,-v.y}
        for x,k in vertices[i] {
            if i==0 || x<lo[k] {lo[k]=x}
            if i==0 || x>hi[k] {hi[k]=x}
        }
    }
    pos:=store_buffer(b,mem.slice_to_bytes(vertices),{kind="VEC3",componentType=5126,count=len(vertices),min=lo,max=hi})
    indices:[len(finishes)][dynamic]u32
    order:[len(finishes)]int
    count:=0
    for f in m.f {
        slot:=b.slots[f.finish]
        a,x,c,d:=f.index[0],f.index[1],f.index[2],f.index[3]
        assert(int(max(a,x,c,d))<len(m.v))
        if len(indices[slot])==0 {
            order[count]=slot
            count+=1
        }
        append(&indices[slot],a,x,c)
        if c!=d {append(&indices[slot],a,c,d)}
    }
    primitives:[dynamic]Primitive
    for slot in order[:count] {
        ix:=indices[slot]
        index:=store_buffer(b,mem.slice_to_bytes(ix[:]),{kind="SCALAR",componentType=5125,count=len(ix)})
        append(&primitives,{slot,index,{pos}})
        delete(ix)
    }
    name,source,key:=group,"",""
    if id>=0 {
        f:=b.rows[id]
        source,key=f.osm_type,f.id
        name=fmt.aprintf("%s %s",f.name!=""?f.name:f.id,group)
    }
    n:=len(b.doc.nodes)
    append(&b.doc.scenes[0].nodes,n)
    append(&b.doc.meshes,{name,primitives})
    append(&b.doc.nodes,{name,n,{group,source,key,m.storey,m.datum}})
}

save_blender :: proc(b:^Blender,dir:string) {
    b.doc.buffers[0].byteLength=len(b.bytes)
    text,err:=json.marshal(b.doc)
    assert(err==nil)
    padded:=(len(text)+3)&~3
    total:=28+padded+len(b.bytes)
    assert(u64(total)<=0xffffffff,"GLB exceeds 32-bit chunk length")
    header:=[5]u32le{0x46546c67,2,u32le(total),u32le(padded),0x4e4f534a}
    bin:=[2]u32le{u32le(len(b.bytes)),0x004e4942}
    file,fault:=os.create(path(dir,"atlas.glb"))
    assert(fault==nil)
    defer os.close(file)
    padding:=[3]byte{32,32,32}
    for data in ([][]byte{mem.slice_to_bytes(header[:]),text,padding[:padded-len(text)],mem.slice_to_bytes(bin[:]),b.bytes[:]}) {
        n,e:=os.write(file,data)
        assert(e==nil && n==len(data))
    }
}
