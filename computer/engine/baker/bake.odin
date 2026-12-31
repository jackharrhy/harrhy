// One project read, one temporary arena per room, one publication. The
// editor and the batch tool both evaluate through author.build.
package baker

import "base:runtime"
import "core:fmt"
import "core:mem/virtual"
import "core:os"
import path "core:path/filepath"
import "core:slice"
import "core:strings"
import "../../core/assets"
import "../project/games"
import "../archive"
import "../author"
import "../cartridge"
import "../compiler"
import "../project"
import "../world"

Source :: struct { id, name, dir, root: string }
Job :: struct {
	game, root: string,
	assets: project.Assets,
	profile: author.Profile,
	dispatch: world.Dispatch,
}

@(private)
maps :: proc(root: string, extra := "") -> ([]Source,string) {
	rows: [dynamic]Source
	for base in ([2]string{root,extra}) {
		if base == "" { continue }
		err := append_maps(&rows,base)
		if err != "" { return nil,err }
	}
	slice.sort_by(rows[:],proc(a,b: Source) -> bool { return a.id < b.id })
	for i in 1..<len(rows) {
		if rows[i].id == rows[i-1].id { return nil,fmt.aprintf("ambiguous room %s",rows[i].id) }
	}
	return rows[:],""
}

@(private)
append_maps :: proc(rows: ^[dynamic]Source, root: string) -> string {
	dir := fmt.aprintf("%s/data/maps",root)
	names, err := author.sources(dir,".fmap",1)
	if err != "" { return err }
	for name in names {
		id,sep,rest := strings.partition(name,"/")
		folder := dir
		if sep != "" {
			if rest != "map.fmap" { continue }
			folder = fmt.aprintf("%s/%s",dir,id)
		} else { id = name[:len(name)-len(".fmap")] }
		if !cartridge.valid_name(id) { return fmt.aprintf("invalid room name %q",id) }
		append(rows,Source{id,fmt.aprintf("data/maps/%s",name),folder,root})
	}
	return ""
}

@(private)
compile_room :: proc(job: ^Job, src: Source, report: ^strings.Builder) -> (cartridge.Room,string) {
	keep := context.allocator
	scratch: virtual.Arena
	defer virtual.arena_destroy(&scratch)
	context.allocator = virtual.arena_allocator(&scratch)
	context.temp_allocator = context.allocator
	text, err := author.read_text(src.root,src.name)
	if err != "" { return {},strings.clone(err,keep) }
	size, issue := author.measure(text)
	if issue != "" { return {},strings.clone(issue,keep) }
	input := compiler.from_project(&job.assets)
	input.id,input.limits = job.game,job.profile.room
	input.live,input.report,input.dispatch = true,true,job.dispatch
	out, scene := author.build(text,{job.root,src.dir},job.profile.settings,&input,{},runtime.default_context().allocator)
	defer author.destroy(&scene)
	if out.err != "" { return {},strings.clone(out.err,keep) }
	if len(out.data) == 0 { return {},"empty room" }
	if len(out.stats.missing) != 0 { fmt.eprintln(src.id,"unresolved materials",out.stats.missing) }
	skipped: map[string]int
	for kind in out.stats.skipped { skipped[kind] += 1 }
	if len(skipped) != 0 { fmt.eprintln(src.id,"uncompiled",skipped) }
	fmt.eprintln(src.id,out.stats.layout.triangles,"triangles,",len(out.data),"bytes")
	write_report(report,compiler.coverage(&out))
	context.allocator = keep
	return compiler.bake(src.id,text,size,&out),""
}

resolve_project :: proc(engine, game: string) -> (name, root, shared, err: string) {
    g, issue := games.read(game)
    return g.id, g.root, fmt.aprintf("%s/engine",engine), issue
}

bake :: proc(engine, game: string, profile: author.Profile, extra := "") -> ([]cartridge.File,string) {
	id, root, shared, rerr := resolve_project(engine, game)
	if rerr != "" { return nil, rerr }
	lib := Library{root,shared,profile.package_limits.sheets.side}
	p, err := author.open_project(root,lib.side,shared)
	if err != "" { return nil,err }
	workers: author.Workers
	defer author.stop(&workers)
	job := Job{id,root,p,profile,author.dispatcher(&workers)}
	sources, failure := maps(root,extra)
	if failure != "" { return nil,failure }
	rooms := make([]cartridge.Room,len(sources))
	report := strings.builder_make(context.allocator)
	strings.write_byte(&report,'{')
	for src,i in sources {
		if i != 0 { strings.write_string(&report,",\n") }
		fmt.sbprintf(&report,"\"%s\":",src.id)
		rooms[i],err = compile_room(&job,src,&report)
		if err != "" { return nil,fmt.aprintf("%s: %s",src.id,err) }
	}
	strings.write_string(&report,"}\n")
	defs, problem := author.sources(fmt.aprintf("%s/data/defs/entities",root),".fdef",0)
	if problem != "" { return nil,problem }
	for &name in defs { name = name[:len(name)-len(".fdef")] }
	cart := cartridge.prepare(id,&job.assets,defs,rooms,profile.package_limits)
	ids,graph,issue:=games.workspace(engine,cart.game)
	if issue!="" {return nil,issue}
	if why:=stitch_contract(engine,&cart,ids,graph); why!="" {return nil,why}
	files, fault := cartridge.build(&cart,{&lib,read})
	if fault != "" { return nil,fault }
	// Diagnostics live beside coverage, outside the cartridge. Test tools
	// use the same names and handles as this exact game build.
	names: strings.Builder
	strings.write_byte(&names,'{')
	fmt.sbprintf(&names,"\"stride\":%d,\"surfaceStride\":%d",len(archive.Resource),len(archive.Surface))
	for name in archive.Resource { fmt.sbprintf(&names,",\"%v\":%d",name,archive.resource(name)) }
	for name in archive.Surface { fmt.sbprintf(&names,",\"%v\":%d",name,archive.surface(name)) }
	for name in archive.Game_Mesh { fmt.sbprintf(&names,",\"%v\":%d",name,archive.game_mesh(name)) }
	strings.write_string(&names,"}\n")
	all := make([]cartridge.File,len(files)+3)
	all[len(files)+2] = {"workspace.txt",transmute([]byte)strings.join(ids,"\n")}
	all[len(files)+1] = {"handles.json",names.buf[:]}
	copy(all,files)
	all[len(files)] = {"coverage.json",report.buf[:]}
	return all,""
}

publish :: proc(engine, game, output: string) -> string {
	files,err := bake(engine,game,author.game_profile())
	if err != "" { return err }
	return write_files(files,output)
}

write_files :: proc(files: []cartridge.File, output: string) -> string {
	if output == "" { return "missing bake destination" }
	for file in files {
		if issue := assets.virtual_path(file.path); issue != "" { return fmt.aprintf("%s: %s",file.path,issue) }
	}
	dirs: map[string]bool
	for file in files {
		name := fmt.aprintf("%s/%s",output,file.path)
		dir := path.dir(name)
		if dir not_in dirs {
			if e := os.make_directory_all(dir); e != nil && e != .Exist { return fmt.aprintf("%s: %v",dir,e) }
			dirs[dir] = true
		}
		if e := os.write_entire_file(name,file.data); e != nil { return fmt.aprintf("%s: %v",name,e) }
	}
	return ""
}
