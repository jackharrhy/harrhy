// Preorder word offsets let every ray walk the same stackless tree.
// Cell order can change independently of the spatial partition.
package lighting

import "core:slice"

Block :: struct {
	box: Bounds,
	first, end: int,
}

Plane :: [4]f64

Link :: struct {
	at, parent: int,
}

Tree :: struct {
	nodes: []f64,
	leaves: []int,
	links: []Link,
}

oblique :: proc(p: Plane) -> bool {
	return int(abs(p.x)>1e-12)+int(abs(p.y)>1e-12)+int(abs(p.z)>1e-12) > 1
}

leaf_size :: proc(planes: []Plane) -> int {
	size := 8
	for p in planes { if oblique(p) { size += 4 } }
	return size
}

word_count :: proc(blocks: []Block, planes: []Plane) -> int {
	size := max(0,len(blocks)-1)*8
	for b in blocks { size += leaf_size(planes[b.first:b.end]) }
	return size
}

write_bounds :: proc(out: []f64, box: Bounds) {
	for k in 0..<3 { out[k], out[3+k] = box[0][k], box[1][k] }
}

leaf :: proc(nodes: []f64, at: int, box: Bounds, planes: []Plane) -> int {
	write_bounds(nodes[at:],box)
	end := at+8
	for &p in planes {
		if oblique(p) {
			copy(nodes[end:end+4],p[:])
			end += 4
		}
	}
	nodes[at+6], nodes[at+7] = f64(end), f64((end-at-8)/4)
	return end
}

Item :: struct {
	cell: int,
	center: f64,
}

less :: proc(a,b: Item) -> bool {
	return a.center < b.center || (a.center == b.center && a.cell < b.cell)
}

// Children choose their own axes. Only partition membership matters here.
// Bound work on adversarial brush order by sorting the remaining interval
// if quickselect fails to narrow it after four full scans.
partition :: proc(items: []Item) {
	mid := len(items)/2
	lo, hi, budget := 0, len(items), 4*len(items)
	for hi-lo > 1 {
		budget -= hi-lo
		if budget < 0 {
			slice.sort_by(items[lo:hi], less)
			return
		}
		p := lo+(hi-lo)/2
		pivot := items[p]
		items[p], items[hi-1] = items[hi-1], pivot
		at := lo
		for i in lo..<hi-1 {
			if less(items[i], pivot) {
				items[at], items[i] = items[i], items[at]
				at += 1
			}
		}
		items[hi-1], items[at] = items[at], pivot
		if at == mid || at+1 == mid { return }
		if at < mid { lo = at+1 } else { hi = at }
	}
}

build :: proc(t: Tree, blocks: []Block, planes: []Plane) {
	if len(blocks) == 0 { return }
	items := make([]Item, len(blocks))
	defer delete(items)
	for &item,i in items { item.cell = i }
	branch(t,blocks,planes,items,0,0,-1)
}

branch :: proc(t: Tree, blocks: []Block, planes: []Plane, items: []Item, at, slot, parent: int) -> int {
	t.links[slot] = {at,parent}
	id := items[0].cell
	first := blocks[id]
	if len(items) == 1 {
		t.leaves[id] = slot
		return leaf(t.nodes, at, first.box, planes[first.first:first.end])
	}
	box := first.box
	for item in items[1:] {
		b := blocks[item.cell].box
		for k in 0..<3 {
			box[0][k] = min(box[0][k],b[0][k])
			box[1][k] = max(box[1][k],b[1][k])
		}
	}
	write_bounds(t.nodes[at:],box)
	extent := box[1]-box[0]
	axis := 0
	for k in 1..<3 { if extent[k] >= extent[axis] { axis = k } }
	for &item in items {
		b := blocks[item.cell].box
		item.center = b[0][axis]+b[1][axis]
	}
	partition(items)
	mid := len(items)/2
	right := branch(t,blocks,planes,items[:mid],at+8,slot+1,slot)
	end := branch(t,blocks,planes,items[mid:],right,slot+2*mid,slot)
	t.nodes[at+6], t.nodes[at+7] = f64(end), 0
	return end
}

// Check all sizes before writing. A changed plane count moves every later
// escape offset, so the caller must then rebuild the candidate tree.
refit :: proc(t: Tree, start: int, blocks: []Block, planes: []Plane) -> bool {
	if start < 0 || start > len(t.leaves) || len(blocks) > len(t.leaves)-start { return false }
	for b,i in blocks {
		at := t.links[t.leaves[start+i]].at
		if at+leaf_size(planes[b.first:b.end]) != int(t.nodes[at+6]) { return false }
	}
	for b,i in blocks {
		link := t.links[t.leaves[start+i]]
		leaf(t.nodes,link.at,b.box,planes[b.first:b.end])
		for link.parent >= 0 {
			link = t.links[link.parent]
			a := link.at+8
			c := int(t.nodes[a+6])
			for k in 0..<3 {
				t.nodes[link.at+k] = min(t.nodes[a+k],t.nodes[c+k])
				t.nodes[link.at+3+k] = max(t.nodes[a+3+k],t.nodes[c+3+k])
			}
		}
	}
	return true
}
