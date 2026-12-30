package host

import "base:runtime"
import session "../../../shared/session"
import "core:reflect"
import "../../../engine/archive"

// Native inspection uses the cartridge's names. Resource numbers are build-local.
@(export)
fb_resource :: proc "c"(name:string,index:u32) -> u32 {
	context=runtime.default_context()
	role,ok:=reflect.enum_from_name(archive.Resource,name)
	if ok { return archive.resource(role,index) }
	layer,found:=reflect.enum_from_name(archive.Surface,name)
	if found { return archive.surface(layer,index) }
	mesh,known:=reflect.enum_from_name(archive.Game_Mesh,name)
	return archive.game_mesh(mesh) if known && index==0 else 0
}

@(export)
fb_resource_matches :: proc "c"(id:u32,name:string) -> bool {
	context=runtime.default_context()
	role,ok:=reflect.enum_from_name(archive.Resource,name)
	if ok { return archive.is_resource(id,role) }
	layer,found:=reflect.enum_from_name(archive.Surface,name)
	if found { return id&0xffff!=0 && id==archive.surface(layer,((id&0xffff)-1)/len(archive.Surface)) }
	mesh,known:=reflect.enum_from_name(archive.Game_Mesh,name)
	return known && id==archive.game_mesh(mesh)
}

@(export)
fb_session_next :: proc "c"(step: ^session.Step, clock: ^session.Clock, observation: ^session.Observation) {
	context = runtime.default_context()
	session.advance(step, clock, observation)
}

@(export)
fb_session_surface :: proc "c"(surface: ^session.Surface, out: ^session.Presentation) {
	context = runtime.default_context()
	out^ = session.present(surface)
}


@(export)
fb_session_control :: proc "c"(slots: ^session.Slots, req: ^session.Request, out: ^session.Decision) {
	context = runtime.default_context()
	out^ = session.control(slots,req^)
}

@(export)
fb_session_route :: proc "c"(slots: ^session.Slots, req: ^session.Input, dpr: u32, out: ^session.Routed) {
	context = runtime.default_context()
	out^ = session.route(slots,req^,dpr)
}

@(export)
fb_session_epoch :: proc "c"(next: ^u32) -> u32 {
	context = runtime.default_context()
	return session.allocate(next)
}

@(export)
fb_session_retire :: proc "c"(generation: ^u16) -> bool {
	context = runtime.default_context()
	return session.retire(generation)
}

@(export)
fb_session_wire :: proc "c"(slots: ^session.Slots, table: ^session.Table, op: ^session.Change, out: ^session.Changed) {
	context = runtime.default_context()
	out^ = session.change(slots,table,op^)
}

@(export)
fb_session_source :: proc "c"(slots: ^session.Slots, table: ^session.Table, port, socket: u32) -> i32 {
	context = runtime.default_context()
	return session.source(slots,table,port,socket)
}


@(export)
fb_session_transact :: proc "c"(timeline: ^session.Timeline, tx: ^session.Transaction) {
	context = runtime.default_context()
	session.transact(timeline,tx)
}


@(export)
fb_session_grants :: proc "c"(role: u32, secret, vacancy, requested: bool, out: ^session.Grants) {
	context = runtime.default_context()
	out^ = session.grants(role,secret,vacancy,requested)
}

@(export)
fb_session_event :: proc "c"(role, index: u32, grants: ^session.Grants, e: ^session.Event, out: ^session.Instruction) {
	context = runtime.default_context()
	out^ = session.event(role,index,grants^,e^)
}

@(export)
fb_session_cut :: proc "c"(slots: ^session.Slots, t: ^session.Table, src, dst: u32) -> bool {
	context = runtime.default_context()
	return session.can_cut(slots,t,src,dst)
}

@(export)
fb_session_copy :: proc "c"(src, focus, gesture: u32, elapsed_ns: u64) -> bool {
	context = runtime.default_context()
	return session.copy_allowed(src,focus,gesture,elapsed_ns)
}

@(export)
fb_session_pair :: proc "c"(slots: ^session.Slots, board: u32, slab: bool, out: ^session.Pair) {
	context = runtime.default_context()
	out^ = session.pair(slots,board,slab)
}


@(export)
fb_session_opening :: proc "c"(l: ^session.Launch, out: ^session.Opening) {
	context = runtime.default_context()
	out^ = session.opening(l^)
}

@(export)
fb_session_ready :: proc "c"(flags: ^u32, paused: bool) -> u32 {
	context = runtime.default_context()
	return session.ready(flags,paused)
}

@(export)
fb_session_readable :: proc "c"(slots: ^session.Slots, table: ^session.Table, reader: i32, target: u32) -> bool {
	context = runtime.default_context()
	return session.readable(slots,table,reader,target)
}

@(export)
fb_session_project :: proc "c"(d: ^session.Display, out: ^session.Display_Action) {
	context = runtime.default_context()
	out^ = session.project(d^)
}

@(export)
fb_session_pointer :: proc "c"(p: ^session.Pointer) -> bool {
	context = runtime.default_context()
	return session.map_pointer(p)
}

@(export)
fb_panel_grant :: proc "c"(grants: []session.Panel_Grant, g: ^session.Panel_Grant, err: ^string) {
	context = runtime.default_context()
	err^ = session.panel_grant(grants,g^)
}

@(export)
fb_panel_drive :: proc "c"(grants: []session.Panel_Grant, state: ^session.Panel_State, epoch, port: u32,
                           data: []byte, drive: ^session.Panel_Drive, err: ^string) {
	context = runtime.default_context()
	drive^,err^ = session.panel_drive(grants,state^,epoch,data,port)
}

@(export)
fb_panel_reply :: proc "c"(state: ^session.Panel_State, kind: session.Panel_Kind,
                           sample: ^session.Panel_Sample, pcm: []f32, out: []byte) -> int {
	context = runtime.default_context()
	return session.panel_reply(state,kind,sample,pcm,out)
}

@(export)
fb_guest_admit :: proc "c"(offer: ^session.Offer, io: ^session.Guest_IO) -> i32 {
    context = runtime.default_context()
    return session.admit_io(offer,io^)
}

@(export)
fb_board_plan :: proc "c"(grants: []session.Panel_Grant, limit: u32, audio: bool,
                          live: []session.Board, events: []session.Board_Event,
                          rows: []session.Board_Job, err: ^string) -> int {
    context = runtime.default_context()
    n,msg := session.plan_boards(grants,limit,audio,live,events,rows)
    err^ = msg
    return n
}
