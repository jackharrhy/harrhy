#+build !wasm32
package bento

import "core:fmt"
import "core:strings"

// Cart entry points and texture views are selected after shader compilation.
// Generate the late-bound ABI once for both presenters. All math lives in link.bento.
Link_Kind :: enum { Mesh, Image, Storage, Linear, Grid }

binding :: proc(b: ^strings.Builder, slot: int, name, ty: string, space := "") {
	fmt.sbprintf(b, "@group(0) @binding(%d) var%s %s: %s;\n", slot, space, name, ty)
}

resources :: proc(b: ^strings.Builder, kind: Link_Kind) {
	mesh := kind == .Mesh
	base, depth, data := 1, 7, 4
	fields := "args: vec4f, extent: vec2u,"
	if kind == .Storage { fields = "args: vec4f, extent: vec2u, indirect: u32, depth: u32," }
	if mesh {
		base, depth, data = 5, 11, 8
		fields = "view: mat4x4f, extent: vec2u, count: vec2u, args: vec4f,"
	}
	fmt.sbprintf(b, "struct Invocation {{ %s }}\n", fields)
	binding(b, 0, "root", "Invocation", "<uniform>")
	if mesh {
		for name, i in ([]string{"Point","Row"}) {
			members := "x y z nx ny nz u v" if i == 0 else "x y z qx qy qz qw sx sy sz"
			fmt.sbprintf(b, "struct %s {{ ", name)
			for f in strings.split(members," ") { fmt.sbprintf(b,"%s:f32, ",f) }
			strings.write_string(b,"color:u32, ")
			if i == 1 { strings.write_string(b,"pad:u32, ") }
			strings.write_string(b,"}\n")
			binding(b,2+i,fmt.aprintf("fe%ss",name),fmt.aprintf("array<%s>",name),"<storage, read>")
		}
		binding(b,1,"feDraw","vec4u","<uniform>")
		binding(b,4,"albedo","texture_2d<f32>")
		binding(b,7,"material","sampler")
	} else if kind == .Image {
		binding(b,3,"feOutput","texture_storage_2d<rgba8unorm, write>")
	} else {
		binding(b,3,"words","array<feWord>","<storage, read_write>")
	}
	for name,i in ([]string{"source","detail"}) {
		for view in ([][2]string{{"","2d"},{"_array","2d_array"},{"_cube","cube"},{"_volume","3d"},{"_cubes","cube_array"}}) {
			binding(b,base+i,fmt.aprintf("%s%s",name,view[0]),fmt.aprintf("texture_%s<f32>",view[1]))
		}
		for suffix in ([]string{"","_array"}) {
			binding(b,depth+i,fmt.aprintf("%s_depth%s",name,suffix),fmt.aprintf("texture_depth_2d%s",suffix))
		}
		binding(b,depth+(3 if mesh else 2)+i,fmt.aprintf("%s_filter",name),"sampler")
	}
	binding(b,depth+(2 if mesh else 4),"nearest","sampler")
	for name,i in ([]string{"data0","data1","arguments"}) {
		binding(b,data+i,name,"array<u32>","<storage, read>")
	}
	// Older programs address their packed argument vector by ordinal.
	strings.write_string(b,"fn arg4(i:u32) -> vec4f { return bitcast<vec4f>(vec4u(")
	for i in 0..<4 {
		if i != 0 { strings.write_string(b,", ") }
		fmt.sbprintf(b,"arguments[4u*i+%du]",i)
	}
	strings.write_string(b,")); }\n")
}

dispatch :: proc(b: ^strings.Builder, kind: Link_Kind) {
	size := "8,8" if kind == .Image else "64" if kind == .Linear else "feSize.x,feSize.y,feSize.z"
	fmt.sbprintf(b,"@compute @workgroup_size(%s)\nfn feKernel(",size)
	for arg,i in ([][2]string{{"global_invocation_id","id"},{"local_invocation_id","local"},{"local_invocation_index","index"},{"workgroup_id","group"},{"num_workgroups","groups"}}) {
		if i > 0 && kind != .Grid && !(kind == .Linear && i == 4) { continue }
		if i > 0 { strings.write_string(b,", ") }
		fmt.sbprintf(b,"@builtin(%s) %s: %s",arg[0],arg[1],"u32" if i == 2 else "vec3u")
	}
	strings.write_string(b,") {\n")
	#partial switch kind {
	case .Image:
		strings.write_string(b,"    if feInside(id.xy,root.extent) { textureStore(feOutput,id.xy,kernel(id.xy)); }\n")
	case .Linear:
		strings.write_string(b,"    let i = feIndex(id,groups);\n    if feAllowed(i,root.extent.x,root.indirect,arguments[0]) { compute(i); }\n")
	case .Grid:
		strings.write_string(b,"    grid(id,local,index,group,groups);\n")
	}
	strings.write_string(b,"}\n")
}

mesh_interface :: proc(b: ^strings.Builder) {
	put :: strings.write_string
	put(b,"struct Vertex { id:u32, instance:u32, local:vec3f, world:vec3f, normal:vec3f, uv:vec2f, color:vec4f, tint:vec4f, }\n")
	put(b,"fn fePoint(i:u32, j:u32) -> Pixel {\n")
	// A pulled draw has no fixed vertex or instance data.
	put(b,"    if root.count.x == 0u { var v: Vertex; v.id=i; v.instance=feDraw.x+j; v.color=vec4f(1); v.tint=vec4f(1); return meshVertex(v); }\n")
	put(b,"    if i >= root.count.x { var rejected: Pixel; rejected.clip=vec4f(0,0,-1,1); return rejected; }\n")
	put(b,"    let p=fePoints[i]; let r=feRows[feRow(j,arrayLength(&feRows))];\n")
	put(b,"    let q=feRotation(vec4f(r.qx,r.qy,r.qz,r.qw)); let local=vec3f(p.x,p.y,p.z);\n")
	put(b,"    let world=feWorld(q,local,vec3f(r.sx,r.sy,r.sz),vec3f(r.x,r.y,r.z));\n")
	put(b,"    return meshVertex(Vertex(i,feDraw.x+j,local,world,rotate(q,feNormal(vec3f(p.nx,p.ny,p.nz),vec3f(r.sx,r.sy,r.sz))),vec2f(p.u,p.v),unpack4x8unorm(p.color),unpack4x8unorm(r.color)));\n}\n")
	for ty,i in ([]string{"Pixel","CenterPixel"}) {
		suffix := "" if i == 0 else "Center"
		vertex := "fePoint(i,j)" if i == 0 else "feToCenter(fePoint(i,j))"
		fragment := "p" if i == 0 else "feFromCenter(p)"
		fmt.sbprintf(b,"@vertex fn feVertex%s(@builtin(vertex_index) i:u32, @builtin(instance_index) j:u32) -> %s {{ return %s; }}\n",suffix,ty,vertex)
		fmt.sbprintf(b,"@fragment fn fePixel%s(p: %s) -> @location(0) vec4f {{ return meshPixel(%s); }}\n",suffix,ty,fragment)
	}

	// New carts supply this section from their own varying declarations.
	put(b,"// Legacy mesh interface\n")
	for ty,i in ([]string{"Pixel","CenterPixel"}) {
		fmt.sbprintf(b,"struct %s {{\n    @builtin(position) clip:vec4f,\n",ty)
		for attr,j in ([]string{"uv:vec2f","color:vec4f","world:vec3f","normal:vec3f","extra:vec4f"}) {
			interp := "@interpolate(perspective, sample) " if i == 0 else ""
			fmt.sbprintf(b,"    @location(%d) %s%s,\n",j,interp,attr)
		}
		put(b,"}\n")
		from := "CenterPixel" if i == 0 else "Pixel"
		fn := "feFromCenter" if i == 0 else "feToCenter"
		fmt.sbprintf(b,"fn %s(p: %s) -> %s {{ return %s(p.clip,p.uv,p.color,p.world,p.normal,p.extra); }}\n",fn,from,ty,ty)
	}
	put(b,"fn project(v: Vertex) -> Pixel { return Pixel(feProject(root.view,v.world),v.uv,feTint(v.color,v.tint),v.world,v.normal,vec4f(0)); }\n")
}

link_modules :: proc(s: ^Suite, seed: ^Seed, source: string) -> string {
	p, err := open(seed, source)
	if err != "" { return err }
	defer close(p)
	for kind in Link_Kind {
		b: strings.Builder
		functions: []cstring
		switch kind {
		case .Mesh: functions = []cstring{"link::feRotation","link::rotate","link::feNormal","link::feWorld","link::feProject","link::feTint","link::feRow"}
		case .Image: functions = []cstring{"link::feInside"}
		case .Linear:
			strings.write_string(&b,"alias feWord = u32;\n")
			functions = []cstring{"link::feIndex","link::feAllowed"}
		case .Grid, .Storage:
		}
		if kind == .Mesh || kind == .Image || kind == .Storage { resources(&b,kind) }
		for entry in functions {
			data, failure := emit(p,entry,"wgsl")
			if failure != "" { return failure }
			strings.write_string(&b,data)
		}
		switch kind {
		case .Mesh: mesh_interface(&b)
		case .Image, .Linear, .Grid: dispatch(&b,kind)
		case .Storage:
		}
		names := [Link_Kind]string{.Mesh="mesh",.Image="compute",.Storage="storage",.Linear="linear",.Grid="grid"}
		append(&s.files,Artifact{fmt.aprintf("%s.wgsl",names[kind]),strings.to_string(b)})
	}
	return ""
}
