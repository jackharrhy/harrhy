package controller

when ODIN_ARCH == .wasm32 {
    foreign import lua "footbag.o"
} else {
    foreign import lua "system:c"
}
@(default_calling_convention="c")
foreign lua {
    cj_controller_open :: proc(mem:rawptr,n:i32,text:rawptr,size:i32)->i32 ---
    cj_controller_sample :: proc(mem:rawptr,mode,limit,red:i32)->i32 ---
}

Mode :: enum u32 { Race, Hold, Caution, Attack }
// Runs inside a cartridge. The host owns storage and keeps its address stable.
Storage :: [768]u128
Drive :: struct {
    id, generation: u32,
    mode: Mode,
    speed, limit: i32, // millimetres per second
    fault, red, dirty, powered: bool,
    wakes: u32,
    private: ^Storage,
}
Socket :: enum { Motion, Volume }
Handle :: struct {id,generation:u32, socket:Socket}

open :: proc(d:^Drive,storage:^Storage,id:u32,limit:i32,source:string)->bool {
    if storage==nil || id==0 || limit<1 || limit>3000 || d.generation==max(u32) {return false}
    d.generation+=1
    d.id,d.limit,d.speed,d.mode,d.wakes=id,limit,0,.Race,0
    d.red,d.powered,d.dirty=false,true,true
    d.private=storage
    d.fault=cj_controller_open(d.private,size_of(Storage),raw_data(source),i32(len(source)))<=0
    return !d.fault
}

handle :: proc(d:^Drive)->Handle {return {d.id,d.generation,.Motion}}

revoke :: proc(d:^Drive) {
    d.speed,d.powered,d.dirty=0,false,false
    if d.generation<max(u32) {d.generation+=1}
}

write :: proc(d:^Drive,h:Handle,m:Mode,red:bool)->bool {
    if h!=handle(d) || !d.powered || d.fault || u32(m)>u32(Mode.Attack) {return false}
    d.mode,d.red,d.dirty=m,red,true
    return true
}

wake :: proc(d:^Drive) {
    if !d.dirty || !d.powered || d.fault {return}
    d.dirty=false
    d.wakes+=1
    v:=cj_controller_sample(d.private,i32(d.mode),d.limit,i32(d.red))
    if v<0 || v>d.limit || d.red && v!=0 {
        d.fault,d.speed=true,0
        return
    }
    d.speed=v
}
