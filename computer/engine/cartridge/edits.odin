package cartridge

import "core:fmt"
import "core:math"
import "core:strings"
import "../material"

Cutter :: struct { id: i64, cells: []f64 }
Brush :: struct {
	cells: []f64,
	finish: material.Finish,
	smooth: f64,
	matches: []int,
	mesh, start, count: int,
}
Document :: struct {
	cuts: []Cutter,
	brushes: []Brush,
}

@(private)
array :: proc(out: ^Text, name: string, words: []f64) -> bool {
	fmt.sbprintf(out,"%s := [?]f64{{\n",name)
	for x,i in words {
		if math.is_nan(x) || math.is_inf(x) { return false }
		literal(out,x)
		strings.write_byte(out,',')
		if i%8 == 7 || i+1 == len(words) { strings.write_byte(out,'\n') }
	}
	strings.write_string(out,"}\n")
	return true
}

// Store each room's cell spans once. A freestanding guest binds their
// addresses on entry. Mesh numbers in the compiled image start at one.
edits :: proc(rooms: []Room) -> (string,string) {
	out,solids,cutters: Text
	strings.write_string(&out,"package config\n\n")
	brush_count,base,max_cut,max_src,max_faces := 0,0,0,0,0
	for &room,r in rooms {
		doc := room.document
		if len(doc.cuts) == 0 && len(doc.brushes) == 0 { continue }
		total,faces := 0,0
		ids: map[i64]bool
		for cut,j in doc.cuts {
			if cut.id <= 0 || cut.id > i64(max(u32)) || cut.id in ids {
				return "",fmt.aprintf("expected unique positive cutter ID, got %d",cut.id)
			}
			ids[cut.id] = true
			if len(cut.cells) == 0 { return "",fmt.aprintf("empty cutter %d in editable room",cut.id) }
			name := fmt.aprintf("cut_%d_%d",r,j)
			if !array(&out,name,cut.cells) { return "","nonfinite brush input" }
			fmt.sbprintf(&cutters,"    cutters.items[%d] = {{%d,%d,%s[:]}}\n",base+j,r,cut.id,name)
			total += len(cut.cells)
		}
		max_cut = max(max_cut,total)
		for &b,j in doc.brushes {
			if b.mesh <= 0 { return "","invalid editable surface" }
			name := fmt.aprintf("solid_%d_%d",r,j)
			if !array(&out,name,b.cells) { return "","nonfinite brush input" }
			fmt.sbprintf(&out,"refs_%d_%d := [?]int{{",r,j)
			for id,i in b.matches {
				if id < 0 || id >= len(doc.cuts) { return "","invalid cutter reference" }
				if i > 0 { strings.write_byte(&out,',') }
				fmt.sbprintf(&out,"%d",base+id)
			}
			strings.write_string(&out,"}\n")
			fmt.sbprintf(&solids,"    cut_brushes^[%d] = {{%d,%d,%d,%d,%s[:],refs_%d_%d[:],{{",
			             brush_count,r,b.mesh-1,b.start,b.count,name,r,j)
			for x,k in ([5]f64{b.finish.tint.x,b.finish.tint.y,b.finish.tint.z,b.finish.scale,b.smooth}) {
				if math.is_nan(x) || math.is_inf(x) { return "","invalid editable surface" }
				literal(&solids,x)
				if k == 2 { strings.write_byte(&solids,'}') }
				strings.write_byte(&solids,',')
			}
			fmt.sbprintf(&solids,"%d}}\n",b.finish.slot)
			brush_count += 1
			max_src = max(max_src,len(b.cells),b.count*32)
			faces += b.count
		}
		base += len(doc.cuts)
		max_faces = max(max_faces,faces)
	}
	fmt.sbprintf(&out,"CUT_COUNT :: %d\nCUT_BRUSHES :: %d\nCUT_SHIFT :: %d\n",base,brush_count,max_cut)
	fmt.sbprintf(&out,"CUT_WORDS :: %d\nCUT_FACES :: %d\n",(max_src+max_cut)*4,max_faces*3)
	fmt.sbprintf(&out,"\nbind_cuts :: proc(cutters: ^$C, cut_brushes: ^$B) {{\n%s%s}}\n",strings.to_string(cutters),strings.to_string(solids))
	return strings.to_string(out),""
}
