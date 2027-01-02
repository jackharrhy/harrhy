// The catalog supplies canonical keys and resolves aliases. All indices
// into entries are zero based. Tiles and slots on the GPU start at one.
package material

import "core:fmt"
import "core:math"
import "core:strings"
import "../../core/kv3"

Entry :: struct {
	key:    string,
	doc:    kv3.Document,
	parent: int, // -1 for a root, -2 for a missing base
	picker: bool,
}

Finish :: struct {
	model_wear: bool,
	metallic: f64,
    density:f32,
    stride:[2]f32,
	needs_edges: bool,
	tile:  u32,
	tint:  [3]f64,
	scale: f64,
	slot:  u32,
}

Coating :: struct {
	plies, recipe: byte,
	metal_rough: bool,
	scale:    f32,
	pbr:      [4]byte,
	detail:   [3]byte,
	tint:     [3]byte,
	emissive: [4]byte, // RGB color + strength/16.0
	maps:     [3]u32,  // one-based normal, roughness and emissive-mask texture IDs
}

Binding :: struct {
    acoustic: [7]f32,
	key, picker: string,
	finish:      Finish,
}

Library :: struct {
	bindings: []Binding,
	images:   []string,
	maps:     []string,
	sheets:   [][]Coating,
	layers:   [5]u32,
}

valid_path :: proc(path: string) -> string {
	if !strings.has_suffix(path, ".png") { return fmt.aprintf("expected PNG albedo %s", path) }
	stem := path[:len(path)-4]
	valid := strings.has_prefix(stem, "data/materials/") || strings.has_prefix(stem, "data/textures/")
	n := 0
	for i in 0..<len(stem) {
		c := stem[i]
		if c == '/' {
			if n == 0 || n >= 128 { valid = false }
			n = 0
		} else {
			if !(kv3.ident_start(c) || kv3.decimal(c) || c == '-') { valid = false }
			n += 1
		}
	}
	if !valid || n == 0 || n >= 128 { return fmt.aprintf("invalid albedo path %s", path) }
	return ""
}

// Walking at most the number of entries detects a cycle without a new
// hash table per material. Chain storage is reused across the library.
ancestry :: proc(entries: []Entry, i: int, scratch: []kv3.Document) -> ([]kv3.Document, string, string) {
	j := i
	for k in 0..<len(entries) {
		e := entries[j]
		scratch[k] = e.doc
		if e.parent == -1 { return scratch[:k+1], e.key, "" }
		if e.parent < 0 || e.parent >= len(entries) {
			return nil, "", fmt.aprintf("%s: missing base %s", e.key, kv3.text(e.doc, 0, "base"))
		}
		j = e.parent
	}
	return nil, "", fmt.aprintf("material inheritance cycle at %s", entries[j].key)
}

property :: proc(chain: []kv3.Document, group, name: string) -> ^kv3.Node {
	for d in chain {
		p := kv3.get(d, 0, group) if group != "" else 0
		if i := kv3.get(d, p, name); i >= 0 { return &d[i] }
	}
	return nil
}

number :: proc(n: ^kv3.Node) -> (f64, bool) {
	if n.kind == .Int { return f64(n.value.integer), true }
	if n.kind != .Float { return 0, false }
	x := n.value.vector[0]
	return x, !math.is_inf(x) && !math.is_nan(x)
}

unorm :: proc(x: f64, limit := f64(1)) -> byte {
	return byte(math.round(clamp(x, 0, limit)/limit*255))
}

intern :: proc(paths: ^[dynamic]string, path: string) -> u32 {
	for s, i in paths^ {
		if s == path { return u32(i+1) }
	}
	append(paths, path)
	return u32(len(paths^))
}

Channel :: struct {
	group, name: string,
	initial, limit: f64,
}

channels :: [?]Channel{
	{"pbr", "roughness", 0.88, 1}, {"pbr", "metallic", 0, 1},
	{"pbr", "specular", 0.34, 1}, {"pbr", "normal_scale", 0.22, 1.5},
	{"detail", "macro_strength", 0.08, 0.35}, {"detail", "luma_roughness", 0.1, 0.6},
	{"detail", "ground_grime", 0, 1},
}

definition :: proc(chain: []kv3.Document, root, key: string, images, maps: ^[dynamic]string) -> (Finish, Coating, string) {
	f := Finish{scale = 0.5, tint = {1,1,1}}
	// An inherited detail scale has priority over a top-level fallback.
	scale := property(chain, "detail", "uv_scale")
	if scale == nil { scale = property(chain, "", "uv_scale") }
	if scale != nil {
		x, ok := number(scale)
		if !ok || x <= 0 || x >= 1e10 || f32(x) < 0h00800000 {
			return {}, {}, fmt.aprintf("%s: invalid uv_scale", root)
		}
		f.scale = x
	}
	if tint := property(chain, "pbr", "albedo_tint"); tint != nil {
		valid := tint.kind == .Color
		if valid {
			for &x, i in f.tint {
				x = tint.value.vector[i]
				if math.is_nan(x) || math.is_inf(x) { valid = false }
			}
		}
		if !valid { return {}, {}, fmt.aprintf("%s: invalid albedo_tint", root) }
	}
	c := Coating{scale = f32(f.scale), emissive = {255, 255, 255, 0}}
	if ec := property(chain, "pbr", "emissive_color"); ec != nil {
		if ec.kind != .Color { return {}, {}, fmt.aprintf("%s: invalid emissive_color", root) }
		for i in 0..<3 {
			x := ec.value.vector[i]
			if math.is_nan(x) || math.is_inf(x) { return {}, {}, fmt.aprintf("%s: invalid emissive_color", root) }
			c.emissive[i] = unorm(x)
		}
	}
	if es := property(chain, "pbr", "emissive_strength"); es != nil {
		x, ok := number(es)
		if !ok || x < 0 { return {}, {}, fmt.aprintf("%s: invalid emissive_strength", root) }
		c.emissive[3] = unorm(x, 16)
	}
	if n := property(chain, "detail", "plies"); n != nil {
		if n.kind != .Int || n.value.integer < 0 || n.value.integer > 31 {
			return {}, {}, fmt.aprintf("%s: detail.plies must fit the five-bit sheet field (0..31)", root)
		}
		c.plies = byte(n.value.integer)
	}
	for x, i in f.tint { c.tint[i] = unorm(x) }
	for ch, i in channels {
		x := ch.initial
		if n := property(chain, ch.group, ch.name); n != nil {
			ok: bool
			x, ok = number(n)
			if !ok { return {}, {}, fmt.aprintf("%s: invalid %s", root, ch.name) }
		}
		if i < 4 { c.pbr[i] = unorm(x, ch.limit) } else { c.detail[i-4] = unorm(x, ch.limit) }
	}
	textures :: [?]string{"albedo", "normal", "roughness", "emissive", "metallic"}
	for name, j in textures {
		n := property(chain, "textures", name)
		if n == nil { continue }
		if n.kind != .String && n.kind != .Asset {
			return {}, {}, fmt.aprintf("%s: invalid %s%s", root, name, "" if j == 0 else " path")
		}
		path := n.value.text[0]
		if err := valid_path(path); err != "" {
			return {}, {}, fmt.aprintf("%s: %s", key, err) if j == 0 else err
		}
		if j == 4 {
            if c.maps[2] != 0 || c.maps[1] == 0 || c.emissive[3] != 0 || f.tile == 0 {
                return {},{},fmt.aprintf("%s: metallic map requires albedo and roughness without emission",key)
            }
            c.maps[2] = intern(maps,path)
            c.metal_rough = true
        } else if j == 0 { f.tile = intern(images, path) } else { c.maps[j-1] = intern(maps, path) }
	}
	if n := property(chain,"detail","recipe"); n != nil {
		if n.kind != .String || f.tile != 0 || c.maps != {} || c.plies != 0 {
			return {},{},fmt.aprintf("%s: finish recipe requires untextured stock",key)
		}
		// Recipes use the second detail channel for wear, independent of
		// the narrower luminance-to-roughness range used by texture sheets.
		if wear := property(chain,"detail","wear"); wear != nil {
			amount, ok := number(wear)
			if !ok || !(amount >= 0 && amount <= 1) {
				return {},{},fmt.aprintf("%s: wear must be in [0,1]",key)
			}
			c.detail[1] = unorm(amount)
		}
		switch n.value.text[0] {
		case "poured_concrete": c.recipe = 1
		case "painted_steel": c.recipe = 2
		case "painted_concrete": c.recipe = 3
		case "wood_grain": c.recipe = 4
		case "woven_cloth": c.recipe = 5
		case "moulded_plastic": c.recipe = 6
		case: return {},{},fmt.aprintf("%s: unknown finish recipe",key)
		}
	}
	return f, c, ""
}

// The editor and compiler must agree on which recipes read the seam field.
feed :: proc(c: Coating) -> byte {
	if c.maps != {} { return 0 }
	return min(c.recipe,2)
}

compile :: proc(entries: []Entry, favorites: []int, game: kv3.Document, side: int) -> (Library, string) {
	order := make([dynamic]int, 0, len(entries))
	selected := make([]bool, len(entries))
	for i in favorites {
		if i < 0 || i >= len(entries) { return {}, "unknown favorite material" }
		if selected[i] || strings.has_prefix(entries[i].key, "tools/") {
			return {}, fmt.aprintf("invalid favorite material %s", entries[i].key)
		}
		selected[i] = true
		append(&order, i)
	}
	for pass in 0..<2 {
		for e, i in entries {
			if selected[i] || strings.has_prefix(e.key, "tools/") { continue }
			if strings.has_prefix(e.key, "dev/") == (pass == 1) { append(&order, i) }
		}
	}
	scratch := make([]kv3.Document, len(entries))
	bindings := make([]Binding, len(order))
	images, maps: [dynamic]string
	tables := make([][dynamic]Coating, len(entries)+1)
	for i, pos in order {
		e := entries[i]
		chain, root, err := ancestry(entries, i, scratch)
		if err != "" { return {}, err }
		f, c, failure := definition(chain, root, e.key, &images, &maps)
		if failure != "" { return {}, failure }
		table := &tables[f.tile]
		for existing, slot in table^ {
			if existing == c { f.slot = u32(slot+1); break }
		}
		if f.slot == 0 {
			// A negative f32 carries 17 sun bits and 7 exact finish bits.
			if len(table^) >= 1<<7 { return {}, fmt.aprintf("%s: finish index exceeds packed vertex field", e.key) }
			append(table, c)
			f.slot = u32(len(table^))
		}
		f.model_wear = c.recipe != 0 && c.detail[1] != 0
		f.metallic = f64(c.pbr[1])/255
	f.density=2700
        f.stride={1,1}
		f.needs_edges = feed(c) == 2
        for field,j in ([3]string{"density","step_gain","step_rate"}) {
            if n:=property(chain,"contact",field); n!=nil {
                x,ok:=number(n)
                if !ok || x<=0 || x>(j==0 ? 30000 : 4) { return {},fmt.aprintf("%s: invalid contact.%s",e.key,field) }
                if j==0 { f.density=f32(x) } else { f.stride[j-1]=f32(x) }
            }
        }
        response:=DEFAULT_RESPONSE
        for field,j in RESPONSE_FIELDS {
            if n:=property(chain,"acoustics",field); n!=nil {
                x,ok:=number(n)
                if !ok || x<0 || x>1 { return {},fmt.aprintf("%s: invalid acoustics.%s",e.key,field) }
                response[j]=f32(x)
            }
        }
        bindings[pos] = {key = e.key, finish = f, acoustic=response}
		if e.picker { bindings[pos].picker = stem(e.key) }
	}
	layers: [5]u32
	if g := kv3.get(game, 0, "ground_layers"); g >= 0 {
		if game[g].kind != .Array || game[g].count != 3 && game[g].count != 5 { return {}, "ground_layers needs three or five PNG paths" }
		i := g+1
		for &layer in layers[:game[g].count] {
			path, ok := kv3.as_string(game, i)
			if !ok { return {}, "invalid ground layer" }
			if err := valid_path(path); err != "" { return {}, err }
			layer = intern(&images, path)
			i = game[i].next
		}
	}
	// Tile zero during construction denotes the final neutral sheet.
	sheets := make([][]Coating, len(images)+1)
	for &binding in bindings {
		if binding.finish.tile == 0 { binding.finish.tile = u32(len(sheets)) }
	}
	for table, i in tables {
		if len(table) != 0 { sheets[len(images) if i == 0 else i-1] = table[:] }
	}
	return Library{bindings, images[:], maps[:], sheets, layers}, ""
}

DEFAULT_RESPONSE :: [7]f32{0.12,0.18,0.25,0.25,0.08,0.04,0.02}
RESPONSE_FIELDS :: [?]string{"absorb_low","absorb_mid","absorb_high","scattering","transmit_low","transmit_mid","transmit_high"}
