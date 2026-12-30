package project_controls

// Each Field tracks authored edits separately from incoming values. Only
// values bound by the program can change. Hardware grants are never fields.
SCHEMA :: 0x31444c46 // FLD1
STRIDE :: 5
BOOLEAN :: 0x40000000
UNIT :: 0x80000000
INTEGER :: 0xc0000000
Field :: struct {
    key,serial,gesture,before,value:u32,
}
key :: proc(name:string,kind:u32)->u32 {
    h:=u32(2166136261)
    for c in transmute([]byte)name {h=(h~u32(c))*16777619}
    return h&0x3fffffff | kind
}
valid :: proc(k,value:u32)->bool {
    switch k&0xc0000000 {
    case BOOLEAN: return value<=1
    case UNIT: return transmute(f32)value>=0 && transmute(f32)value<=1
    case INTEGER: return true
    }
    return false
}
toggle :: proc(name:string,value:bool)->Field {
    return {key=key(name,BOOLEAN),value=u32(value)}
}
unit :: proc(name:string,value:f32)->Field {
    return {key=key(name,UNIT),value=transmute(u32)clamp(value,0,1)}
}
integer :: proc(name:string,value:i32)->Field {
    return {key=key(name,INTEGER),value=u32(value)}
}

edit :: proc(f:^Field,gesture:u32,value:u32) {
    if f.value==value || !valid(f.key,value) {return}
    if f.gesture!=gesture || f.serial==0 {f.before=f.value}
    f.gesture=gesture
    f.value=value
    f.serial+=1
}

parameter :: proc(fields:[]Field,schema,index:u32)->u32 {
    if schema!=SCHEMA {return 0}
    if index==0 {return u32(len(fields))}
    i:=(index-1)/STRIDE
    if i>=u32(len(fields)) {return 0}
    row:=transmute([STRIDE]u32)fields[i]
    return row[(index-1)%STRIDE]
}

Route :: [22]byte
encode :: proc(k,value:u32)->(out:Route) {
    copy(out[:],"/edit/")
    hex:="0123456789abcdef"
    for word,i in ([2]u32{k,value}) {
        for j in 0..<8 {out[6+8*i+7-j]=hex[(word>>uint(j*4))&15]}
    }
    return
}

apply :: proc(fields:[]Field,data:[]byte)->bool {
    if len(data)!=size_of(Route) || string(data[:6])!="/edit/" {return false}
    words:[2]u32
    for digit,i in data[6:] {
        n:u32
        if digit>='0' && digit<='9' {n=u32(digit-'0')}
        else if digit>='a' && digit<='f' {n=10+u32(digit-'a')}
        else {return false}
        words[i/8]=words[i/8]*16+n
    }
    if !valid(words[0],words[1]) {return false}
    for &f in fields {
        if f.key==words[0] {
            f.value=words[1]
            return true
        }
    }
    return false
}
