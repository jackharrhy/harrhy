#+build !windows
package mount

import "core:strings"
import p "core:sys/posix"

@(private)
load :: proc(root: string, parts: []string, limit: int) -> ([]byte, Status) {
	flags := p.O_Flags{.NOFOLLOW,.NONBLOCK,.CLOEXEC}
	fd := p.open(strings.clone_to_cstring(root),flags+{.DIRECTORY})
	if fd < 0 { return nil, .Missing if p.get_errno() == .ENOENT else .Error }
	defer { p.close(fd) }
	for part,i in parts {
		mode := flags
		if i+1 < len(parts) { mode += {.DIRECTORY} }
		child := p.openat(fd,strings.clone_to_cstring(part),mode)
		if child < 0 { return nil, .Missing if p.get_errno() == .ENOENT else .Error }
		p.close(fd)
		fd = child
	}
	st: p.stat_t
	if p.fstat(fd,&st) != .OK || !p.S_ISREG(st.st_mode) || st.st_size < 0 || i64(st.st_size) > i64(limit) { return nil,.Error }
	data := make([]byte,int(st.st_size))
	for at := 0; at < len(data); {
		got := p.read(fd,raw_data(data[at:]),uint(min(len(data)-at,1<<30)))
		if got < 0 && p.get_errno() == .EINTR { continue }
		if got <= 0 { return nil,.Error }
		at += int(got)
	}
	return data,.Ok
}
