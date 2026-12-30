// Generators describe solids in a local frame. The host supplies scripts
// and invokes the VM. The engine owns the mapping to world-space brushes.
package generator

import "core:fmt"
import "core:math"
import "core:strings"
import "../../core/kv3"
import "../source"

Point :: [3]f64

Frame :: struct {
	origin, angles: Point,
	owner:          i64,
	local:          bool,
}

rotate :: source.rotate

@(rodata) axes := [3]Point{{1,0,0}, {0,1,0}, {0,0,1}}

// Extract YXZ angles from the composed local axes. Choose Z=0 at a pole.
compose :: proc(parent, child: Point) -> Point {
	if parent == {} { return child }
	if child == {} { return parent }
	basis: [3]Point
	for axis, i in axes { basis[i] = rotate(rotate(axis, child), parent) }
	x, y, z := basis[0], basis[1], basis[2]
	pitch := math.asin(clamp(-z.y, -1, 1))
	yaw, roll := math.atan2(-x.z, x.x), f64(0)
	if abs(math.cos(pitch)) > 1e-7 {
		yaw, roll = math.atan2(z.x, z.z), math.atan2(x.y, y.y)
	}
	return Point{pitch, yaw, roll}*(180/math.PI)
}

finite :: proc(p: Point) -> bool {
	for x in p {
		if math.is_nan(x) || math.is_inf(x) { return false }
	}
	return true
}

parameters :: proc(parent, def: kv3.Document, owner: i64, stock: kv3.Document = nil) -> (Frame, kv3.Document, string) {
	b: kv3.Builder
	root := kv3.begin(&b, "", .Object)
	// Preserve field order. Last occurrence wins for overrides.
	docs := [2]kv3.Document{def, parent}
	for d, index in docs {
		params := kv3.get(d, 0, "params")
		if params < 0 || d[params].kind != .Object { continue }
		for i := params+1; i < d[params].next; i = d[i].next {
			value := i
			if index == 0 {
				if j := kv3.get(d, i, "default"); j >= 0 { value = j }
			}
			kv3.put_tree(&b, d[i].key, d, value)
		}
	}
	if kv3.get(def,0,"stock_product") >= 0 {
		settings := kv3.get(stock,0,"settings")
		if settings<0 || stock[settings].kind!=.Object || kv3.text(stock,0,"kind")!="stock" {
			return {},nil,fmt.aprintf("invalid stock settings for %s",kv3.text(def,0,"stock_product"))
		}
		for d in docs {
			if kv3.get(d,kv3.get(d,0,"params"),"stock")>=0 { return {},nil,"stock is supplied by stock_product" }
		}
		kv3.put_tree(&b,"stock",stock,settings)
	}
	kind := kv3.text(parent, 0, "kind")
	frame := Frame{owner = owner, local = kind == "ent" || kind == "scatter"}
	frame.origin, _ = source.point(parent, kv3.get(parent, 0, "pos"))
	frame.angles, _ = source.point(parent, kv3.get(parent, 0, "rot"))
	lo, low := source.point(parent, kv3.get(parent, 0, "min"))
	hi, high := source.point(parent, kv3.get(parent, 0, "max"))
	if kind != "scatter" && low && high && lo.x < hi.x && lo.y < hi.y && lo.z < hi.z {
		frame.origin = lo+(hi-lo)*0.5
		frame.origin.y = lo.y
		kv3.put(&b, "has-bounds", .Bool, {integer = 1})
		names :: [?]string{"bounds-w", "bounds-h", "bounds-d"}
		for key, k in names {
			kv3.put(&b, key, .Float, {vector = {max(0.5, hi[k]-lo[k]), 0, 0, 0}})
		}
	}
	anchor := kv3.get(parent, 0, "anchor")
	if kind == "gen" && anchor >= 0 {
		point, ok := source.point(parent, anchor)
		if !ok || !finite(point) { return {}, nil, "generator anchor must be a finite point" }
		local: Point
		for axis, k in axes {
			v := (point-frame.origin)*rotate(axis, frame.angles)
			local[k] = v.x+v.y+v.z
		}
		kv3.put_point(&b, "local-anchor", local)
	}
	if frame.local { frame.origin, frame.angles = {}, {} }
	kv3.finish(&b, root)
	return frame, b.nodes[:], ""
}

emit :: proc(frame: Frame, kind: string, args: kv3.Document) -> (kv3.Document, string) {
	n := 3 if kind == "text" else 2
	if len(args) == 0 || args[0].kind != .Array || args[0].count < n || args[0].count > n+1 {
		return nil, fmt.aprintf("g/%s needs two corners, a label for text and optional properties", kind)
	}
	second := args[1].next
	lo, low := source.point(args, 1)
	hi, high := source.point(args, second)
	if !low || !high || !finite(lo) || !finite(hi) { return nil, "invalid generator corner" }
	middle := lo+(hi-lo)*0.5
	shift := frame.origin+(rotate(middle, frame.angles)-middle)
	b: kv3.Builder
	root := kv3.begin(&b, "", .Object)
	kv3.put_text(&b, "kind", kind)
	kv3.put_point(&b, "min", lo+shift)
	kv3.put_point(&b, "max", hi+shift)
	opts := args[second].next
	if kind == "text" {
		if args[opts].kind != .String { return nil, "g/text needs a string" }
		kv3.put_tree(&b, "text", args, opts)
		opts = args[opts].next
	}
	rot := frame.angles
	if opts < len(args) && args[opts].kind != .Null {
		if args[opts].kind != .Object { return nil, "expected generator properties" }
		keys :: [?]string{
			"name", "mat", "color", "emission", "steps", "dir", "segs", "group", "solid", "csg", "csg-targets", "plant-clearance",
			"luxel", "angle", "thickness", "font", "label", "uv-mode", "uv-scale", "uv-offset", "uv-rot", "faces",
		}
		for key in keys {
			if j := kv3.get(args, opts, key); j >= 0 {
				field, _ := strings.replace_all(key, "-", "_")
				kv3.put_tree(&b, field, args, j)
			}
		}
		if j := kv3.get(args, opts, "interior"); j >= 0 {
			p, ok := source.point(args,j)
			if !ok || !finite(p) { return nil, "invalid interior witness" }
			kv3.put_point(&b,"interior",frame.origin+rotate(p,frame.angles))
		}
		if j := kv3.get(args, opts, "rot"); j >= 0 {
			child, ok := source.point(args, j)
			if !ok || !finite(child) { return nil, "invalid generator corner" }
			rot = compose(rot, child)
		}
	}
	if rot != {} { kv3.put_point(&b, "rot", rot) }
	kv3.put(&b, "id", .Int, {integer = frame.owner})
	kv3.put_text(&b, "csg_scope", fmt.aprintf("generator-%d", frame.owner))
	kv3.finish(&b, root)
	return b.nodes[:], ""
}

// Entity and scatter templates keep the parent. Generated children
// precede any hand-authored brushes in its local coordinate system.
attach :: proc(parent, children: kv3.Document, owner: i64) -> (kv3.Document, string) {
	if len(parent) == 0 || len(children) == 0 || parent[0].kind != .Object || children[0].kind != .Array { return nil, "invalid entity" }
	b: kv3.Builder
	root := kv3.begin(&b, "", .Object)
	inserted := false
	for i := 1; i < parent[0].next; i = parent[i].next {
		if parent[i].key != "brushes" || inserted {
			kv3.put_tree(&b, parent[i].key, parent, i)
			continue
		}
		if parent[i].kind != .Array {
			return nil, fmt.aprintf("invalid child brushes on %d", owner)
		}
		at := kv3.begin(&b, "brushes", .Array)
		for j := 1; j < children[0].next; j = children[j].next { kv3.put_tree(&b, "", children, j) }
		for j := i+1; j < parent[i].next; j = parent[j].next { kv3.put_tree(&b, "", parent, j) }
		kv3.finish(&b, at)
		inserted = true
	}
	if !inserted { kv3.put_tree(&b, "brushes", children, 0) }
	kv3.finish(&b, root)
	return b.nodes[:], ""
}
