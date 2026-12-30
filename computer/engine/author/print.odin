package author

import "core:crypto/sha2"
import "core:fmt"
import "core:mem"
import "core:slice"
import "core:strings"
import "../../core/kv3"
import "../../sdk/odin/fgs"
import "../compiler"
import "../print"
import "../world"

// Only the original SDK plotter and rasterizer still require a C boundary.
when ODIN_OS == .Windows {
    foreign import sdk "system:computer_core_c89.lib"
} else {
    foreign import sdk "system:computer_core_c89"
}
@(private, default_calling_convention="c")
foreign sdk {
	fb_tex_plot_notice :: proc(title,body: cstring, accent,paper,medium: byte, w,h: u16,
	                           work: rawptr, n: u32, dst: rawptr, cap: u32, used: ^u32) -> i32 ---
	fb_vec_validate :: proc(data: rawptr,n: u32,s: ^fgs.Sheet) -> i32 ---
	fb_vec_to_rgba_ex :: proc(data: rawptr,n: u32,paper: byte,dst: rawptr,w,h: u32) -> i32 ---
	fb_vec_paper_rgba8 :: proc(paper: byte) -> u32 ---
	fb_vec_pen_rgba8 :: proc(paper,pen: byte) -> u32 ---
}

@(private)
Print :: struct {
	sheet: print.Sheet,
	plot: []byte,
	page: ^Page,
	limit: int,
	err: string,
}

@(private)
prepare_print :: proc(tx: ^Transaction, brush: kv3.Document) -> (job: Print, id: [32]byte, err: string) {
	ref := strings.trim_space(kv3.text(brush,0,"print"))
	info: kv3.Document
	if ref != "" {
		data, issue := print_asset(tx,ref,".fprint")
		if issue != "" { return {},{},issue }
		info,err = document(data,ref)
		if err != "" { return }
	}
	s, problem := print.sheet(brush,info)
	if problem != "" { return {},{},problem }
	job.sheet,job.limit = s,tx.settings.texture
	if ref == "" {
		label := strings.clone_to_cstring(kv3.text(brush,0,"label"))
		body := strings.clone_to_cstring(kv3.text(brush,0,"text"))
		work := make([]u64, (512<<10)/8)
		buf := make([]byte,256<<10)
		used: u32
		if fb_tex_plot_notice(label,body,s.accent,s.paper,s.style[1],s.mm.x,s.mm.y,raw_data(work),u32(len(work)*8),
		                      raw_data(buf),u32(len(buf)),&used) == 0 {
			return {},{},"cannot draw notice"
		}
		job.plot = buf[:used]
	} else {
		job.plot, err = print_asset(tx, kv3.text(info,0,"frozen_plot"), ".fplot")
		if err != "" { return }
	}
	h: sha2.Context_256
	sha2.init_256(&h)
	params := [5]u32le{u32le(s.width),u32le(s.height),u32le(s.mm.x),u32le(s.mm.y),u32le(job.limit)}
	sha2.update(&h,slice.reinterpret([]byte,params[:]))
	sha2.update(&h,s.style[:])
	sha2.update(&h,job.plot)
	sha2.final(&h,id[:])
	return
}

@(private)
rasterize :: proc(j: ^Print) -> string {
	s := j.sheet
	data := raw_data(j.plot)
	n := u32(len(j.plot))
	v: fgs.Sheet
	if int(n) != len(j.plot) || fb_vec_validate(data,n,&v) == 0 { return "invalid FGS1 plot" }
	paper := byte(v.paper)
	p := print.Plot{
		size = {f32(v.width_x10)*0.1,f32(v.height_x10)*0.1},
		paper = fb_vec_paper_rgba8(paper),
		curves = v.curves.data[:int(v.curves.count)*24],
		shapes = (cast([^][32]byte)v.shapes.data)[:v.shapes.count],
		instances = (cast([^][40]byte)v.instances.data)[:v.instances.count],
		clips = (cast([^][16]byte)v.clips.data)[:v.clips.count],
	}
	for &pen,i in p.pens { pen = fb_vec_pen_rgba8(paper,byte(i)) }
	pixels := make([]byte,int(s.width)*int(s.height)*4)
	if fb_vec_to_rgba_ex(data,n,0,raw_data(pixels),s.width,s.height) == 0 { return "cannot rasterize print" }
	result, err := print.pack(s,pixels,&p,j.limit)
	if err != "" { return err }
	j.page.value.poster = slice.clone(result, compiler.allocator(j.page))
	return ""
}

@(private)
run_prints :: proc(user: rawptr, first,end: int) {
	jobs := cast([^]Print)user
	for i in first..<end {
		scratch: mem.Dynamic_Arena
		mem.dynamic_arena_init(&scratch)
		defer mem.dynamic_arena_destroy(&scratch)
		context.allocator = mem.dynamic_arena_allocator(&scratch)
		context.temp_allocator = context.allocator
		j := &jobs[i]
		if err := rasterize(j); err != "" { j.err = strings.clone(err,compiler.allocator(j.page)) }
	}
}

// Only unique sheets are rasterized. Workers write disjoint pages. Their
// order of completion cannot affect texture IDs or brush ordering.
@(private)
posters :: proc(tx: ^Transaction, plan: ^compiler.Plan, pages: []^Page, previous: ^Revision, dispatch: world.Dispatch) -> string {
	seen: map[[32]byte]^Page
	if previous != nil {
		for p in previous.value.resolved {
			if p != nil && len(p.value.poster) > 0 { seen[p.value.poster_id] = p }
		}
	}
	jobs: [dynamic]Print
	for need in plan.needs {
		if need.kind != .Poster { continue }
		j,id,err := prepare_print(tx,need.doc)
		if err != "" { return fmt.aprintf("print brush %d: %s",need.at,err) }
		if p := seen[id]; p != nil {
			pages[need.at] = compiler.share(p)
			continue
		}
		j.page = compiler.create(compiler.Resource,tx.storage)
		j.page.value.poster_id = id
		seen[id],pages[need.at] = j.page,j.page
		append(&jobs,j)
	}
	if len(jobs) == 0 { return "" }
	world.parallel(dispatch,raw_data(jobs),len(jobs),1,run_prints)
	for job in jobs { if job.err != "" { return strings.clone(job.err) } }
	return ""
}
