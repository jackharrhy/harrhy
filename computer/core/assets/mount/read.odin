// Resolve untrusted relative names beneath a host-selected directory.
// Callers own the arena. Missing is distinct from a policy or read failure.
package mount

import "core:strings"
import assets ".."

Status :: enum { Ok, Missing, Error }

read :: proc(root, relative: string, limit := max(int)) -> ([]byte, Status) {
	if root == "" || strings.index_byte(root,0) >= 0 || assets.virtual_path(relative) != "" { return nil,.Error }
	parts := strings.split(relative, "/")
	return load(root,parts,limit)
}

