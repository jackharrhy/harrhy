package session

import "base:runtime"
import "../../../core/projection"
import "../../../sdk/odin/canvas"
import controls "../../../server/game/controls"

display: projection.View
transfer: [dynamic]byte

@(export)
view_tag :: proc "c" () -> u32 { return canvas.VIEW }

@(export)
view_data :: proc "c" (size:int) -> uintptr {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    if size<=0 || resize(&transfer,size)!=nil {return 0}
    return uintptr(raw_data(transfer))
}

@(export)
view_receive :: proc "c" (board:u32) -> int {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    if board==0 {
        delete(display.image)
        delete(display.patch)
        delete(display.sockets)
        display={}
        return 0
    }
    if !projection.receive(&display,board,transfer[:]) {return -1}
    return len(display.image)
}

@(export)
view_width :: proc "c" () -> u32 {return display.layout.x}
@(export)
view_height :: proc "c" () -> u32 {return display.layout.y}
@(export)
view_density :: proc "c" () -> u32 {return display.density}

@(export)
view_image :: proc "c" () -> uintptr {return uintptr(raw_data(display.image))}

@(export)
view_image_size :: proc "c" () -> int {return len(display.image)}
@(export)
view_patch :: proc "c" () -> uintptr {return uintptr(raw_data(display.patch))}
@(export)
view_patch_size :: proc "c" () -> int {return len(display.patch)}

// Return the validated payload length. The host retains the bytes until
// this intent reaches the head of the ordinary room input queue.
@(export)
view_propose :: proc "c" (id,board:u32) -> int {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    if state.guest || board!=display.board || (id!=canvas.PROPOSE && id!=canvas.WRITE) {return 0}
    _,body,ok:=projection.proposal(id,board,transfer[:])
    if !ok {return -1}
    append(&play.pending,{kind=.Input,player=play.seat,action=controls.STUDIO_ACTION,argument=u32(len(body))})
    return len(body)
}

@(export)
view_sending :: proc "c" () -> bool {
    return play.inflight.kind==.Input && play.inflight.action==controls.STUDIO_ACTION
}

@(export)
view_receipt :: proc "c" () -> u64 {return play.accepted.tick}

@(export)
view_attenuation :: proc "c" () -> u32 {return display.attenuation}

@(export)
view_sockets :: proc "c" () -> int {return len(display.sockets)}
@(export)
view_socket_name :: proc "c" (i:int) -> uintptr {return uintptr(&display.sockets[i].name[0])}
@(export)
view_socket_length :: proc "c" (i:int) -> int {return len(canvas.socket_name(&display.sockets[i]))}
@(export)
view_socket_pin :: proc "c" (i:int) -> u32 {return u32(display.sockets[i].pin)}
@(export)
view_socket_image :: proc "c" (i:int) -> u32 {return u32(display.sockets[i].image)}
