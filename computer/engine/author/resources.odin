// Resolve authored objects once per affected brush. A preview owns immutable
// pages for devices and lettering. Edits share unchanged pages.
package author

import "core:slice"
import "core:strings"
import "../../core/kv3"
import "../compiler"
import "../manifold"
import "../panel"
import "../world"

Page :: compiler.Page(compiler.Resource)
Revision :: compiler.Page(compiler.State)

@(private)
resolve :: proc(tx: ^Transaction, page: ^Page, needs: []compiler.Need) -> string {
	dst := &page.value
	keep := compiler.allocator(page)
	if needs[0].kind == .Child_Glyph {
		dst.children = make([]world.External, len(needs), keep)
	}
	for need, j in needs {
		switch need.kind {
		case .Poster: unreachable()
		case .Height:
			data, err := height(tx,need.doc)
			if err != "" { return err }
			dst.dem = data
		case .Model:
			ref := strings.trim_prefix(strings.trim_space(kv3.text(need.doc,0,"model")),"res://")
			f := fetch(tx,{.Game,ref})
			if f.status != .Ok { continue } // leave dst.model nil -> compiler logs skipped
			if mdl, ok := compiler.load_model_bytes(f.bytes, keep); ok {
				dst.model = mdl
			}
		case .Device:
			context.allocator = keep
			context.temp_allocator = keep
			item, err := panel.load_device({tx, tx.settings.scripts, device_file}, need.doc)
			if err != "" { return err }
			dst.device = item
		case .Glyph, .Child_Glyph:
			// Keep only the final cells. Mesh and font scratch die with the edit.
			cells, _, err := manifold.glyph_cells(need.doc)
			if err != "" { return err }
			saved := slice.clone(cells, keep)
			if need.kind == .Glyph { dst.glyph = saved }
			else { dst.children[j] = {need.child, saved} }
		}
	}
	return ""
}

@(private)
compile :: proc(tx: ^Transaction, plan: ^compiler.Plan, input: ^compiler.Input, previous: ^Revision) -> (out: compiler.Output, next: ^Revision) {
	n := len(plan.brushes)
	input.resources = make([]compiler.Resource, n)
	pages := make([]^Page, n)
	defer { for p in pages { compiler.release(p) } }
	ch := plan.change
	if ch.kind != .Full {
		delta := 1 if ch.kind == .Insert else -1 if ch.kind == .Remove else 0
		if previous == nil || len(previous.value.resolved)+delta != n ||
		   ch.at < 0 || ch.at >= n+int(delta < 0) { return {err="invalid asset patch"}, nil }
		for &p, i in pages {
			if i == ch.at && delta >= 0 { continue }
			old := i if i < ch.at else i-delta
			p = compiler.share(previous.value.resolved[old])
		}
	}

	// Model pages contain immutable mesh data. Every placement still
	// supplies its own transform, material overrides and contact mask.
	// Never intern across transactions, since a path can be reimported.
	models := make(map[string]^Page)
	defer delete(models)
	// The document reader emits child needs together in source order.
	for i := 0; i < len(plan.needs); {
		need := plan.needs[i]
		end := i+1
		for end < len(plan.needs) && plan.needs[end].at == need.at { end += 1 }
		key := ""
		if need.kind == .Model && end == i+1 {
			key = strings.trim_prefix(strings.trim_space(kv3.text(need.doc,0,"model")),"res://")
			if prior := models[key]; prior != nil {
				pages[need.at] = compiler.share(prior)
				i = end
				continue
			}
		}
		if need.kind != .Poster {
			p := compiler.create(compiler.Resource, tx.storage)
			pages[need.at] = p
			if err := resolve(tx,p, plan.needs[i:end]); err != "" {
				return {err=strings.clone(err)}, nil
			}
			if key != "" && p.value.model != nil { models[key] = p }
		}
		i = end
	}
	if err := posters(tx, plan, pages, previous, input.dispatch); err != "" { return {err=err}, nil }
	for p, i in pages {
		if p != nil { input.resources[i] = p.value }
	}
	out, next = compiler.compile_plan(plan, input, previous, tx.storage)
	if next != nil {
		next.value.resolved = slice.clone(pages, compiler.allocator(next))
		for p in pages { compiler.share(p) }
	}
	return
}
