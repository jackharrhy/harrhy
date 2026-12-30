// One immutable project per game. The editor, cold compiler and cartridge
// writer all use the same KV3 documents, finish slots and texture order.
package project

import "core:fmt"
import "core:strings"
import "../../core/kv3"
import "../material"

Assets :: struct {
	game, defaults: kv3.Document,
	library: material.Library,
}

load :: proc(manifest, settings: string, files: []material.File, side: int) -> (a: Assets, err: string) {
	game,issue := kv3.parse(strings.clone(manifest))
	if issue.line != 0 { return {},fmt.aprintf("game.kv3:%d: %s",issue.line,issue.message) }
	a.game = game
	if settings != "" {
		doc,fault := kv3.parse(strings.clone(settings))
		if fault.line != 0 { return {},fmt.aprintf("game.fproj:%d: %s",fault.line,fault.message) }
		if start := kv3.text(doc,0,"default_map"); start != "" && start != kv3.text(game,0,"start") {
            return {},"default_map differs from program/game.kv3 start"
        }
        if i := kv3.get(doc,0,"default_sky"); i >= 0 {
			b: kv3.Builder
			kv3.put_tree(&b,"",doc,i)
			a.defaults = b.nodes[:]
		}
	}
	a.library,err = material.compile_game(material.catalog(files),game,side)
	return
}
