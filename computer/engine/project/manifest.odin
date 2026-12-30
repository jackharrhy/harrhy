// Interpret a project without opening a file or guessing host path syntax.
// All strings borrow the input document or constants in this package.
package project

import "core:strings"
import "../../core/kv3"

Mount :: struct {
	path:       string,
	under_data: bool,
}

Manifest :: struct {
	name, id, default_map, default_mode: string,
	data, schemas, player_profile, palette:         string,
	maps, materials, entities, generators:          Mount,
	export_dir, export_format, bad_field:          string,
	order:                                         f64,
	has_id, has_map, has_mode:                     bool,
	merge_by_material, auto_on_save, primary:       bool,
}

text :: proc(doc: kv3.Document, key: string, fallback := "", parent := 0) -> string {
	s, ok := kv3.as_string(doc, kv3.get(doc, parent, key))
	return s if ok else fallback
}

flag :: proc(doc: kv3.Document, parent: int, key: string, fallback := false) -> bool {
	i := kv3.get(doc, parent, key)
	return doc[i].value.integer != 0 if i >= 0 && doc[i].kind == .Bool else fallback
}

directory :: proc(doc: kv3.Document, key, fallback: string) -> string {
	dir := strings.trim_space(text(doc, key))
	return dir if dir != "" else fallback
}

mount :: proc(doc: kv3.Document, key, fallback, subdir: string) -> Mount {
	if kv3.get(doc, 0, key) < 0 && kv3.get(doc, 0, "data_dir") >= 0 {
		return {subdir, true}
	}
	return {directory(doc, key, fallback), false}
}

// An omitted mount inherits data_dir. An explicitly empty one resets to
// the project-relative default. Keep empty optional strings distinct too.
game_info :: proc(doc: kv3.Document) -> Manifest {
	m := defaults()
	m.name = text(doc, "title")
	m.default_map = text(doc, "start")
	m.has_map = true
	m.primary = flag(doc, 0, "primary")
	i := kv3.get(doc, 0, "order")
	if i >= 0 {
		if doc[i].kind == .Float { m.order = doc[i].value.vector[0] }
		if doc[i].kind == .Int { m.order = f64(doc[i].value.integer) }
	}
	m.maps = {"maps", true}
	m.materials = {"materials", true}
	m.entities = {"defs/entities", true}
	m.generators = {"defs/generators", true}
	m.player_profile = "data/defs/player.fdef"
	return m
}

@(private)
defaults :: proc() -> Manifest {
	return Manifest{
		data = "data", schemas = "schemas", export_format = "tscn",
		merge_by_material = true, order = 10,
	}
}

read :: proc(doc: kv3.Document, game: bool) -> Manifest {
	if game { return game_info(doc) }
	m := defaults()
	fields :: [?]string{
		"id", "default_map", "default_mode", "data_dir",
		"maps_dir", "materials_dir", "entities_dir", "generators_dir",
		"schemas_dir", "player_profile", "palette",
	}
	for key in fields {
		i := kv3.get(doc, 0, key)
		if i >= 0 {
			if _, ok := kv3.as_string(doc, i); !ok {
				m.bad_field = key
				return m
			}
		}
	}
	m.name = text(doc, "name")
	m.id, m.has_id = kv3.as_string(doc, kv3.get(doc, 0, "id"))
	m.default_map, m.has_map = kv3.as_string(doc, kv3.get(doc, 0, "default_map"))
	m.default_mode, m.has_mode = kv3.as_string(doc, kv3.get(doc, 0, "default_mode"))
	m.data = directory(doc, "data_dir", "data")
	m.maps = mount(doc, "maps_dir", "maps", "maps")
	m.materials = mount(doc, "materials_dir", "materials", "materials")
	m.entities = mount(doc, "entities_dir", "entities", "defs/entities")
	m.generators = mount(doc, "generators_dir", "generators", "defs/generators")
	m.schemas = directory(doc, "schemas_dir", "schemas")
	m.player_profile = strings.trim_space(text(doc, "player_profile"))
	m.palette = strings.trim_space(text(doc, "palette"))
	exp := kv3.get(doc, 0, "export")
	if exp >= 0 {
		m.export_dir = strings.trim_space(text(doc, "dir", "", exp))
		format := strings.trim_space(text(doc, "format", "", exp))
		if format != "" { m.export_format = format }
		m.merge_by_material = flag(doc, exp, "merge_by_material", true)
		m.auto_on_save = flag(doc, exp, "auto_on_save")
	}
	return m
}
