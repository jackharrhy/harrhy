package stream

import le "core:encoding/endian"

// Raw VGM 1.61+, as emitted by Furnace. Validate the entire first pass
// before making it available to the callback. The player owns no file IO.
read :: proc(data:[]byte, offset:int)->u32 {
    v,_:=le.get_u32(data[offset:],.Little)
    return v
}

Stream :: struct {
    data:[]byte,
    clocks:[3]u32,
    ym:u32,
    used:[3]bool,
    ended:bool,
    at:int,
    time,next:u64,
}

Writer :: #type proc(rawptr,int,u8,u8,u8)->bool

advance :: proc(v:^Stream, state:rawptr=nil, write:Writer=nil)->bool {
    for v.at<len(v.data) {
        cmd:=v.data[v.at]
        v.at+=1
        switch cmd {
        case 0x66:
            v.ended=true
            return true
        case 0x61:
            if len(v.data)-v.at<2 {return false}
            ticks,_:=le.get_u16(v.data[v.at:],.Little)
            v.at+=2
            v.next+=u64(ticks)
        case 0x62: v.next+=735
        case 0x63: v.next+=882
        case 0x70..=0x7f: v.next+=u64(cmd)-111
        case 0x50,0x4f,0xa0,0xb3:
            addr:u8
            if cmd>=0xa0 {
                if v.at==len(v.data) {return false}
                addr=v.data[v.at]
                v.at+=1
            }
            if v.at==len(v.data) {return false}
            value:=v.data[v.at]
            v.at+=1
            port:=0 if cmd<0xa0 else (1 if cmd==0xa0 else 2)
            if v.clocks[port]==0 || (port==1 && addr>15) ||
                (port==2 && !(addr<=22 || (addr>=32 && addr<=47))) {return false}
            v.used[port]=true
            if write!=nil && !write(state,port,cmd,addr,value) {return false}
            continue
        case: return false
        }
        return true
    }
    return false
}

open :: proc(v:^Stream,data:[]byte,state:rawptr=nil,check:Writer=nil)->bool {
    if len(data)<0x84 || string(data[:4])!="Vgm " ||
       read(data,4)!=u32(len(data)-4) || read(data,8)<0x161 {return false}
    offset:=read(data,0x34)
    if offset<0x50 || offset>=u32(len(data)-0x34) {return false}
    v.data=data[0x34+int(offset):]
    v.clocks={read(data,0xc),read(data,0x74),read(data,0x80)}
    if v.clocks[0]>10000000 || v.clocks[1]>4000000 ||
       (v.clocks[2]!=0 && v.clocks[2]!=4194304) {return false}
    v.ym=u32(data[0x78])
    if v.clocks[1]!=0 && v.ym!=0 && v.ym!=16 {return false}
    for !v.ended {
        if !advance(v,state,check) || v.next>u64(max(u32)) {return false}
    }
    if v.next==0 || v.next!=u64(read(data,0x18)) || v.used==([3]bool{}) {return false}
    v.time,v.next,v.at,v.ended=0,0,0,false
    return true
}
