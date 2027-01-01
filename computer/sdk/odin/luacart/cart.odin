package luacart

import le "core:encoding/endian"
import cp "computer:checkpoint"
import c "computer:controls"
import d "computer:display"
import "computer:draw"
import fe "computer:posix"

foreign import lua "footbag.o"
@(default_calling_convention="c")
foreign lua {
    cj_open_game :: proc(src:rawptr,n:i32)->rawptr ---
    cj_close_game :: proc(g:rawptr) ---
    cj_frame :: proc(g:rawptr,cmds:rawptr,cap:i32,value:^u32,t,x,y:f32,pressed,held:i32,meter:f32)->i32 ---
}

game:rawptr
commands:[2048]d.Command
board:[1]c.Field
saved := [?]cp.Field{{1,.U32,1,0}}
ticks,gesture:u32
viewport,mouse:d.Point
loaded,pressed,held:bool

start :: proc(h:fe.Host,source,field:string)->fe.Error {
    context=fe.guest_context()
    caps:=fe.host_caps(h) or_return
    viewport={f32(caps.display_width),f32(caps.display_height)}
    loaded,pressed,held=false,false,false
    ticks,gesture=0,0
    mouse={}
    board[0]=c.integer(field,0)
    data:[4]byte
    n:=cp.load(h,&saved,&data)
    if n<0 {return .Invalid}
    if n>0 {board[0].value,_=le.get_u32(data[:],.Little)}
    game=cj_open_game(raw_data(source),i32(len(source)))
    if game==nil {return .Invalid}
    return .None
}

save :: proc(out:[^]byte,capacity:u32)->i32 {
    context=fe.guest_context()
    data:[4]byte
    le.put_u32(data[:],.Little,board[0].value)
    return cp.save(out,capacity,saved[:],data[:])
}

stop :: proc() {
    cj_close_game(game)
    game=nil
}

parameter :: proc(schema,index:u32)->u32 {
    context=fe.guest_context()
    return c.parameter(board[:],schema,index)
}

control :: proc(e:^fe.Event,rx:[^]u8) {
    if e.tag==.Viewport {viewport={f32(e.u[0]),f32(e.u[1])}}
    if e.tag==.Intent && e.u[0]==0 {c.apply(board[:],rx[e.off:e.off+e.len])}
    if e.tag==.Pointer && viewport.x>0 && viewport.y>0 {
        p:=fe.pointer(e)
        mouse={480*p.x/viewport.x,270*p.y/viewport.y}
        held=p.buttons&1!=0
        if p.kind==1 && held {pressed=true}
    }
    if e.tag==.Key && e.u[1]==1 && e.u[0]==44 {pressed=true}
}

frame :: proc "contextless"(h:fe.Host,rx:[^]u8,n,dt:u32,r:draw.Ring)->fe.Error {
    context=fe.guest_context()
    pressed=false
    fe.each_event(rx[:n],control) or_return
    if !loaded {d.upload_font(h,r,2) or_return}
    value:=board[0].value
    count:=cj_frame(game,&commands[0],len(commands),&value,f32(ticks)/300,mouse.x,mouse.y,i32(pressed),i32(held),0)
    if count<0 {return .Invalid}
    if pressed {gesture+=1;c.edit(&board[0],gesture,value)}
    d.submit(r,d.List{storage=commands[:],count=int(count)},1,1,2,{480,270}) or_return
    loaded=true
    ticks+=dt
    return .None
}

tick :: proc(h:fe.Host,rx:[^]u8,n:u32,tx:[^]u8,cap:u32)->i32 {
    return draw.tick(h,rx,n,tx,cap,frame)
}
