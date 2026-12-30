package socket

import "base:runtime"
import "core:fmt"
import "core:strings"

when #config(SESSION_TLS_TEST,false) {
	foreign import civet "../../../target/migration/network/civetweb.o"
} else {
	foreign import civet "../../../target/migration/network/loopback.o"
}

Port :: struct {
	protocol, port, secure, redirect: i32,
	reserved: [4]i32,
}

Connect :: #type proc "c"(conn, data: rawptr) -> i32

@(default_calling_convention="c")
foreign civet {
	mg_init_library :: proc(features: u32) -> u32 ---
	mg_exit_library :: proc() -> u32 ---
	mg_start :: proc(callbacks, user: rawptr, options: [^]cstring) -> rawptr ---
	mg_stop :: proc(server: rawptr) ---
	mg_get_server_ports :: proc(server: rawptr, count: i32, ports: ^Port) -> i32 ---
	mg_set_request_handler :: proc(server: rawptr, uri: cstring, handler: Connect, data: rawptr) ---
	mg_write :: proc(conn: rawptr, buf: rawptr, size: uint) -> i32 ---
	mg_get_request_info :: proc(conn: rawptr) -> ^Request_Info ---
	mg_get_header :: proc(conn: rawptr, name: cstring) -> cstring ---
}


// Only the prefix of CivetWeb's request metadata is needed.
Request_Info :: struct { method, request_uri: cstring }

Admission :: struct {
	service, origin, room, build, protocol, code: string,
}

Listener :: struct {
	admit: proc(data: rawptr, admission: Admission) -> (int, string),
	server: rawptr,
	origin: string,
	port: i32,
	data: rawptr,
}

// The private admission handler requires
// a server key. No socket I/O occurs under the simulation lock.
seat_request :: proc "c"(conn, data: rawptr) -> i32 {
	context = runtime.default_context()
	defer free_all(context.temp_allocator)
	s := (^Listener)(data)
	info := mg_get_request_info(conn)
	status, body := 403, ""
	if info != nil && string(info.method) == "POST" && string(info.request_uri) == "/internal/seat" && mg_get_header(conn,"Origin") == nil {
		status, body = s.admit(s.data, {
			service = string(mg_get_header(conn,"Authorization")),
			origin = string(mg_get_header(conn,"X-Room-Origin")),
			room = string(mg_get_header(conn,"X-Room")),
			build = string(mg_get_header(conn,"X-Build")),
			protocol = string(mg_get_header(conn,"X-Protocol")),
			code = string(mg_get_header(conn,"X-Seat")),
		})
	}
	response := fmt.tprintf("HTTP/1.1 %d Response\r\nContent-Type: application/json\r\nContent-Length: %d\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n%s",status,len(body),body)
	mg_write(conn,raw_data(response),uint(len(response)))
	return i32(status)
}

// Loopback files and private HTTP admission only.
start :: proc(s: ^Listener, root: cstring, workers: int, pem: cstring = nil) -> bool {
	features := u32(0x03) if pem != nil else u32(0x01)
	if mg_init_library(features) & features != features { return false }
	threads := strings.clone_to_cstring(fmt.tprintf("%d",workers),context.temp_allocator)
	options := [?]cstring{
		"document_root", root, "enable_directory_listing","no","ssi_pattern","",
		"extra_mime_types",".mjs=text/javascript,.wasm=application/wasm",
		"num_threads", threads, "tcp_nodelay", "1",
		"listening_ports", "127.0.0.1:0s" if pem != nil else "127.0.0.1:0",
		"ssl_certificate" if pem != nil else nil, pem, "ssl_protocol_version", "4", nil,
	}
	s.server = mg_start(nil,nil,raw_data(options[:]))
	if s.server == nil { mg_exit_library(); return false }
	port: Port
	if mg_get_server_ports(s.server,1,&port) != 1 || (port.secure != 0) != (pem != nil) || port.port < 1 {
		mg_stop(s.server)
		mg_exit_library()
		return false
	}
	s.port = port.port
	s.origin = fmt.aprintf("%s://127.0.0.1:%d","https" if pem != nil else "http",s.port)
	if s.admit != nil { mg_set_request_handler(s.server,"/internal/seat",seat_request,s) }
	return true
}

stop :: proc(s: ^Listener) {
	mg_stop(s.server)
	mg_exit_library()
	delete(s.origin)
	s^ = {}
}
