package main

import "core:fmt"
import arch "shared:building"
import "core:os"
import "core:strings"
import "core:math"
import la "core:math/linalg"
import "core:mem"
import "core:encoding/json"
import "engine:author"
import "engine:compiler"
import s "shared:site"

finishes := [s.Surface]string{
    .Grass="grass", .Asphalt="asphalt", .Walk="walk", .Parking="ink", .Water="jade",
    .White="chalk", .Yellow="ochre", .Brick="brick", .Buff="buff", .Glass="glass",
    .Metal="enamel", .Block="cast_in_place", .Trim="cast_in_place", .Link="glass", .Grey="cast_in_place",
    .Green="jade", .Brown="bark", .Slate="ink", .Oxide="brick", .Felt="grey",
    .Plaza="buff", .Bark="bark", .Fir="fir", .Spruce="fir", .Birch="fir",
    .Maple="fir", .Alder="fir",
}

// Blender gets the same resolved stock that World packs. glTF stores
// baseColorFactor in linear space. Recipes remain editable in World.
Preview :: struct {
    name: string,
    tint: [3]f64,
    roughness, metallic: f64,
}

write_palette :: proc(project,out:string) {
    assets,err:=author.open_project(project,author.game_profile().package_limits.sheets.side,"engine")
    if err!="" {fmt.eprintln(err); os.exit(1)}
    preview:[len(finishes)]Preview
    for name,kind in finishes {
        i:=int(kind)
        for item in assets.library.bindings {
            if item.picker!=name {continue}
            f:=item.finish
            coating:=assets.library.sheets[f.tile-1][f.slot-1]
            preview[i]={name,f.tint,f64(coating.pbr[0])/255,f.metallic}
            break
        }
        if preview[i].name=="" {
            fmt.eprintln("Missing World material",name,"in",project)
            os.exit(1)
        }
    }
    bytes,fault:=json.marshal(preview[:])
    assert(fault==nil)
    assert(os.write_entire_file(fmt.tprintf("%s.palette",out),bytes)==nil)
}

Batch :: struct {
    vertices: [dynamic][9]f32,
    indices: [dynamic]u32,
}
Group :: struct {
    batches: [s.Surface]Batch,
    lo,hi: s.Vec,

}
Survey :: struct {
    solids: strings.Builder,
    count: int,
    groups: map[string]^Group,
    order: [dynamic]string,
    spawn: s.Vec,
    distance: f32,
    clearance: [dynamic]s.Block,
}

world_point :: proc(p:s.Vec) -> s.Vec { return {p.x,p.z,-p.y} }

collect_world :: proc(sc:^Survey, m:s.Mesh, layer:string) {
    if layer=="Ground" {return}
    key:=layer
    g:=sc.groups[key]
    if g==nil {
        g=new(Group)
        g.lo=world_point(m.v[0])
        g.hi=g.lo
        sc.groups[key]=g
        append(&sc.order,key)
    }
    for v in m.v {
        p:=world_point(v)
        for k in 0..<3 {g.lo[k]=min(g.lo[k],p[k]);g.hi[k]=max(g.hi[k],p[k])}
    }
    for f in m.f {
        batch:=&g.batches[s.Surface(f.finish)]
        for j in 2..<4 {
            if j==3 && f.index[2]==f.index[3] {continue}
            a:=world_point(m.v[f.index[0]])
            b:=world_point(m.v[f.index[j-1]])
            c:=world_point(m.v[f.index[j]])
            n:=la.cross(b-a,c-a)
            if la.length2(n)<1e-12 {continue}
            n=la.normalize(n)
            if layer=="Paths" || layer=="Roads" {
                p:=(a+b+c)/3
                distance:=math.sqrt(p.x*p.x+p.z*p.z)+(6 if layer=="Roads" else 0)
                if sc.distance==0 || distance<sc.distance {
                    east_north:=s.Point{f64(p.x),-f64(p.z)}
                    if s.clear(east_north,sc.clearance[:]) && s.clear(east_north+s.Point{0,5},sc.clearance[:]) {
                        sc.distance,sc.spawn=distance,p
                    }
                }
            }
            for p in ([3]s.Vec{a,b,c}) {
                u:=p.z if abs(n.x)>0.6 else p.x
                v:=p.z if abs(n.y)>0.6 else -p.y
                append(&batch.indices,u32(len(batch.vertices)))
                append(&batch.vertices,[9]f32{p.x,p.y,p.z,n.x,n.y,n.z,u*0.25,v*0.25,transmute(f32)u32(0xffffffff)})
            }
        }
    }
}

write_world :: proc(sc:^Survey, grid:s.Raster, dir, slug:string) {
    half:=f64(grid.w-1)*grid.cell/2
    extent:=max(half*2+grid.cell,512)
    p:=sc.spawn
    if sc.distance==0 {p.y=s.ground_at(grid,{0,0})}
    doc:strings.Builder
    fmt.sbprintf(&doc,`// fbag format:map version:1
{{
 world = {{
  display_name = "%s"
  default_mode = "sandbox"
  enclosed = false
  sky = {{ preset = "coastal_clear" sun_yaw = -110 sun_pitch = 38 sun_energy = 1.1 ambient_energy = 0.67 fog_density = 0 shadows = true }
  bounds = {{ min = vec3(-%f,-%f,-%f) max = vec3(%f,%f,%f) }
 }
 brushes = [
`,slug,extent,extent,extent,extent,extent,extent)
    fmt.sbprintf(&doc,"  {{ id = 1 kind = \"spawn\" role = \"player\" pos = vec3(%f,%f,%f) yaw = 0 }\n",p.x,p.y+0.4,p.z)
    fmt.sbprintf(&doc,"  {{ id = 2 kind = \"terrain\" mat = \"grass\" heightmap = \"survey.fhm\" min = vec3(-%f,-%f,-%f) max = vec3(%f,%f,%f) cell_size = %f }\n",half,extent,half,half,extent,half,grid.cell)
    fmt.sbprint(&doc,strings.to_string(sc.solids))
    for key,i in sc.order {
        g:=sc.groups[key]
        pos:=(g.lo+g.hi)/2
        r:=(g.hi-g.lo)/2; for &x in r {x=max(x,0.01)}
        subs:[dynamic]compiler.Model_Submesh
        primary:=""
        for &b,k in g.batches {
            if len(b.vertices)==0 {continue}
            if primary=="" {primary=finishes[k]}
            for &v in b.vertices {v[0]-=pos.x;v[1]-=pos.y;v[2]-=pos.z}
            append(&subs,compiler.Model_Submesh{mem.slice_to_bytes(b.vertices[:]),b.indices[:],finishes[k]})
        }
        if len(subs)==0 {continue}
        model:=compiler.Model_Mesh{submeshes=subs[:]}
        data:=compiler.save_model_bytes(&model)
        defer delete(data)
        file:=fmt.aprintf("object-%d.fbmd",i+3)
        assert(os.write_entire_file(fmt.tprintf("%s/%s",dir,file),data)==nil)
        fmt.sbprintf(&doc,"  {{ id = %d kind = \"model\" pos = vec3(%f,%f,%f) pick_half = vec3(%f,%f,%f) solid = false mat = \"%s\" model = \"data/maps/%s/%s\" }\n",i+3+sc.count,pos.x,pos.y,pos.z,r.x,r.y,r.z,primary,slug,file)
    }
    fmt.sbprint(&doc," ]\n}\n")
    assert(os.write_entire_file(fmt.tprintf("%s/map.fmap",dir),transmute([]byte)strings.to_string(doc))==nil)
}

write_brush :: proc(sc:^Survey, b:arch.Brush, mat, group:string) {
    sc.count+=1
    fmt.sbprintf(&sc.solids,`{{ id = %d kind = "convex" group = "%s" name = "%v-%d-%d" mat = "%s" finishes = ["cast_in_place","painted_concrete","enamel","brick","buff","glass","grey","ink","jade","bark"] verts = [`,sc.count+2,group,b.role,b.level,sc.count,mat)
    for p,i in b.vertices {
        if i>0 {fmt.sbprint(&sc.solids,",")}
        fmt.sbprintf(&sc.solids,"vec3(%.5f,%.5f,%.5f)",p.x,p.z,-p.y)
    }
    fmt.sbprint(&sc.solids,"] }\n")
}
