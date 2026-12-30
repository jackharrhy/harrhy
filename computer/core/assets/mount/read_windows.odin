package mount

import "core:fmt"
import win "core:sys/windows"

@(private)
load :: proc(root: string, parts: []string, limit: int) -> ([]byte, Status) {
	// Deny delete sharing on each ancestor until the leaf is closed.
	held: [dynamic]win.HANDLE
	defer { for h in held { win.CloseHandle(h) } }
	path := root
	for i in 0..=len(parts) {
		if i != 0 { path = fmt.aprintf("%s\\%s",path,parts[i-1]) }
		wide := win.utf8_to_wstring_alloc(path)
		h := win.CreateFileW(wide,win.GENERIC_READ,win.FILE_SHARE_READ,nil,win.OPEN_EXISTING,
		                      win.FILE_FLAG_OPEN_REPARSE_POINT | win.FILE_FLAG_BACKUP_SEMANTICS,nil)
		if h == win.INVALID_HANDLE_VALUE {
			code := win.GetLastError()
			if code == 2 || code == 3 { return nil,.Missing }
			return nil,.Error
		}
		append(&held,h)
		info: win.BY_HANDLE_FILE_INFORMATION
		if !win.GetFileInformationByHandle(h,&info) { return nil,.Error }
		flags := info.dwFileAttributes
		if flags & win.FILE_ATTRIBUTE_REPARSE_POINT != 0 ||
		   (flags & win.FILE_ATTRIBUTE_DIRECTORY != 0) != (i < len(parts)) { return nil,.Error }
		if i < len(parts) { continue }
		size := u64(info.nFileSizeHigh)<<32 | u64(info.nFileSizeLow)
		if size > u64(limit) { return nil,.Error }
		bytes := make([]byte, int(size))
		for at := 0; at < len(bytes); {
			got: u32
			if !win.ReadFile(h, &bytes[at], u32(min(len(bytes)-at,1<<30)), &got, nil) || got == 0 { return nil,.Error }
			at += int(got)
		}
		return bytes,.Ok
	}
	return nil,.Error
}
