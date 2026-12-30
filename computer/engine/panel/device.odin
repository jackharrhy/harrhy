package panel

import "core:fmt"
import "core:strings"
import boards "../../core/board"
import "../../core/kv3"
import "../cartridge"
import "../source"

Device :: struct {
	rule: kv3.Document,
	board: ^Board,
}

// Mounted file data must live as long as the resolved device. A host can
// supply project files from disk, a packed cart or an editor transaction.
Library :: struct {
	user: rawptr,
	limits: type_of(Script_Limits),
	read: proc(user: rawptr, path: string) -> (text, err: string),
}

@(private)
file :: proc(lib: Library, uri, dir, ext: string) -> (string, string) {
	prefix := fmt.aprintf("res://data/%s/", dir)
	if !strings.has_prefix(uri, prefix) || !strings.has_suffix(uri, ext) {
		return "", fmt.aprintf("invalid mounted resource %s", uri)
	}
	name := strings.trim_suffix(uri[len(prefix):], ext)
	if !cartridge.valid_name(name) { return "", fmt.aprintf("invalid resource name %s", name) }
	return lib.read(lib.user, uri[len("res://"):])
}

@(private)
document :: proc(lib: Library, uri, dir, ext: string) -> (kv3.Document, string) {
	text, err := file(lib, uri, dir, ext)
	if err != "" { return nil, err }
	d, issue := kv3.parse(text)
	if issue.message != "" { return nil, fmt.aprintf("%s:%d: %s", uri, issue.line, issue.message) }
	if ext == ".fpart" {
		if path := kv3.text(d,0,"stock_product"); path != "" {
			product,problem := document(lib,path,"defs/stock",".fdef")
			if problem!="" { return nil,fmt.aprintf("%s.stock_product -> %s: %s",uri,path,problem) }
			if _,why := sheet_plan(d,product); why!="" {
				return nil,fmt.aprintf("%s.stock_product -> %s: %s",uri,path,why)
			}
		}
		return drawing(d,uri,lib.limits if lib.limits != {} else Script_Limits)
	}
	return d, ""
}

@(private)
mount_job :: proc(out: ^kv3.Builder, lib: Library, rule: kv3.Document, uri: string) -> string {
	job, err := document(lib, uri, "cartridges", ".fcart")
	if err != "" { return err }
	if kv3.text(job, 0, "kind") != "fjob" { return fmt.aprintf("%s: expected an FJOB cartridge", uri) }
	program := kv3.text(job, 0, "gcode_path")
	if program == "" {
		part, problem := document(lib, kv3.text(job, 0, "part_path"), "parts", ".fpart")
		if problem != "" { return problem }
		kv3.put_tree(out, "mounted_part", part, 0)
	} else {
		code, problem := file(lib, program, "gcode", ".nc")
		if problem != "" { return problem }
		// CAM moves replace the feature path, never the drawing's stock.
		blank := job
		if path := kv3.text(job,0,"part_path"); path != "" {
			if kv3.get(job,0,"stock_mm") >= 0 { return fmt.aprintf("%s: stock_mm duplicates part_path",uri) }
			drawing,why := document(lib,path,"parts",".fpart")
			if why!="" { return why }
			blank = drawing
		}
		stock := kv3.get(blank, 0, "stock_mm")
		if stock < 0 { return "job needs stock dimensions" }
		part := kv3.begin(out, "mounted_part", .Object)
		kv3.put_text(out, "code", kv3.text(job, 0, "id"))
		kv3.put_text(out, "model", kv3.text(job, 0, "label"))
		kv3.put_tree(out, "stock_mm", blank, stock)
		for key in ([3]string{"stock_mat","stock_product","finish_mat"}) {
			if i := kv3.get(blank,0,key); i>=0 { kv3.put_tree(out,key,blank,i) }
		}
		kv3.put(out, "endmill_r_mm", .Float, {vector = {source.number(rule, "min_tool_r_mm", 1), 0, 0, 0}})
		kv3.put_text(out, "datum", "bed")
		kv3.put_text(out, "gcode", code)
		kv3.finish(out, part)
	}
	for field in ([4]string{"cusp_mm", "arc_allowance_mm", "square_steps", "laser_etch"}) {
		i := kv3.get(job, 0, field)
		if i >= 0 { kv3.put_tree(out, field, job, i) }
	}
	return ""
}

load_device :: proc(lib: Library, brush: kv3.Document) -> (^Device, string) {
	uri := kv3.text(brush, 0, "device")
	if !strings.has_prefix(uri, "res://data/devices/") || !strings.has_suffix(uri, ".fdevice") { return nil, "" }
	rule, err := document(lib, uri, "devices", ".fdevice")
	if err != "" { return nil, err }
	if !kv3.flag(brush,0,"exhibit") && kv3.text(rule, 0, "kind") != "board_wall" &&
	   kv3.text(rule, 0, "panel_layout") == "" { return nil, "" }
	id := kv3.text(rule, 0, "board_preset")
	text, failure := file(lib, fmt.aprintf("res://data/boards/%s.fboard", id), "boards", ".fboard")
	if failure != "" { return nil, failure }
	board, issue := boards.parse_preset(id, text)
	if issue != "" { return nil, issue }

	out: kv3.Builder
	root := kv3.begin(&out, "", .Object)
	for i := 1; i < len(rule); i = rule[i].next {
		kv3.put_tree(&out, rule[i].key, rule, i)
	}
	if path := kv3.text(rule,0,"part"); path != "" {
		part,problem := document(lib,path,"parts",".fpart")
		if problem != "" { return nil,problem }
		kv3.put_tree(&out,"fascia",part,0)
	}
	for socket in source.elements(rule, "sockets") {
		if kv3.text(socket, 0, "kind") != "fjob" { continue }
		job := kv3.text(brush, 0, "job_cart")
		if job == "" { job = kv3.text(socket, 0, "default_cart") }
		if problem := mount_job(&out, lib, rule, job); problem != "" { return nil, problem }
		break
	}
	mounts := source.elements(rule, "mounts")
	if len(mounts) > 0 {
		drawings := kv3.begin(&out, "drawings", .Object)
		seen := make(map[string]bool)
		for mount in mounts {
			path := kv3.text(mount, 0, "part")
			if seen[path] { continue }
			part, problem := document(lib, path, "parts", ".fpart")
			if problem != "" { return nil, problem }
			kv3.put_tree(&out, path, part, 0)
			seen[path] = true
		}
		kv3.finish(&out, drawings)
	}
	kv3.finish(&out, root)
	result := new(Device)
	result^ = {out.nodes[:], board}
	return result, ""
}
