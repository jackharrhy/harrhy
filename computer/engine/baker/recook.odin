package baker

import "core:fmt"
import "core:os"
import "core:strconv"
import "core:strings"
import "../../core/assets"
import "../author"
import "../cartridge"

// Use the full baker's project, compiler and encoders. Publish only after
// all members of the edit (including the picker mip) have been cooked.
recook :: proc(engine,game:string, profile:author.Profile, play,kind,name,dst:string) -> string {
	id, root, shared, rerr := resolve_project(engine, game)
	if rerr != "" { return rerr }
	index,e := os.read_entire_file(fmt.aprintf("%s/game.index",play),context.allocator)
	if e != nil { return "missing game.index" }
	base: assets.Paged_Archive
	defer assets.paged_close(&base)
	if why := assets.paged_open(&base,fmt.aprintf("%s/game.pack",play),index); why != "" { return why }
	lib := Library{root,shared,profile.package_limits.sheets.side}
	project,err := author.open_project(root,lib.side,shared)
	if err != "" { return err }
	files: []cartridge.File
	if kind == "--room" {
		sources,issue := maps(root)
		if issue != "" { return issue }
		workers: author.Workers
		defer author.stop(&workers)
		job := Job{id,root,project,profile,author.dispatcher(&workers)}
		report := strings.builder_make(context.allocator)
		for src in sources {
			if src.id != name { continue }
			room,why := compile_room(&job,src,&report)
			if why != "" { return why }
			data,problem := cartridge.room_asset(room)
			if problem != "" { return problem }
			files = make([]cartridge.File,1)
			files[0] = {fmt.aprintf("assets/%s.fbr",name),data}
			break
		}
		if len(files) == 0 { return "unknown room" }
	} else {
		tile,ok := strconv.parse_int(name)
		if !ok || tile < 0 { return "expected a zero-based finish index" }
		key :: "assets/materials.rgba"
		pack := &base
		span := base.spans[key]
		patch := assets.Patch{path=dst}
		defer assets.patch_close(&patch)
		if os.exists(dst) {
			if why := assets.patch_refresh(&patch,&base); why != "" { return why }
			if key in patch.media { pack = patch.media[key]; span.at = 0 }
		}
		tiles := make([]byte,span.size)
		if n,good := assets.paged_read(pack,span,0,tiles); !good || n != len(tiles) { return "cannot read picker mips" }
		project_data := cartridge.prepare(game,&project,nil,nil,profile.package_limits)
		b := cartridge.Build{reader={&lib,read},profile=strings.builder_make(context.allocator),manifest=strings.builder_make(context.allocator)}
		chain:=fmt.aprintf("assets/finish_%d.bc1",tile)
		if why := cartridge.sheets(&b,&project_data,tile,tiles,chain in base.spans); why != "" { return why }
		if chain in base.spans {
			found:=false
			for file in b.files { if file.path==chain { found=true } }
			if !found { return "compressed material layout changed, republish the game" }
		}
		if b.err != "" { return b.err }
		// A cutout in the base release has no block slot. A later opaque
		// revision still uses its RGBA image until the next full publish.
		kept := 0
		for file in b.files {
			if strings.has_suffix(file.path,".bc1") && file.path not_in base.spans { continue }
			b.files[kept] = file
			kept += 1
		}
		files = b.files[:kept]
	}
	dir := os.dir(dst)
	if dir == "" { dir = "." }
	tmp,issue := os.make_directory_temp(dir,".recook-",context.allocator)
	if issue != nil { return "cannot stage cooked files" }
	defer os.remove_all(tmp)
	if why := write_files(files,tmp); why != "" { return why }
	edits := make([]string,len(files))
	for file,i in files { edits[i] = fmt.aprintf("%s=%s/%s",file.path,tmp,file.path) }
	return assets.patch_write(dst,&base,edits)
}
