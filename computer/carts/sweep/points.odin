package sweep

import "computer:audio"
import "computer:panel"
import cp "computer:checkpoint"
import fe "computer:posix"
import v "computer:vector"
import le "core:encoding/endian"
import "core:math"

foreign import memory "footbag.o"
foreign memory {
    fe_wasm_arena :: proc "c"(bytes:u32)->rawptr ---
}

Point :: audio.Dot
notes:[]Point
undo_count:int
revision,resume_phase,authored:u32
selected:int
moving,new_note:bool
seed:u32=491
record:=[?]cp.Field{{1,.U32,2,0}}

space :: proc(count:int)->[]Point {
    if count<=0 || count>int(max(i32))/size_of(Point) {return nil}
    base:=cast([^]Point)fe_wasm_arena(u32(count*size_of(Point)))
    if base==nil {return nil}
    return base[:count]
}

add :: proc(q:Point)->bool {
    next:=space(len(notes)+1)
    if next==nil {return false}
    next[len(notes)]=q
    notes=next
    undo_count=0
    return true
}

// Validate the entire payload before compacting into the front of the arena.
// Live network edits leave transport, knobs and the oscillator phase alone.
decode :: proc(bytes:[]byte, resume:bool)->bool {
    if len(bytes)<audio.DOT_HEADER+8 || len(bytes)%8!=0 || !cp.valid(bytes) {return false}
    payload:=bytes[audio.DOT_HEADER:]
    tag,_:=le.get_u32(payload,.Little)
    if tag!=audio.DOT_TAG {return false}
    for i:=8;i<len(payload);i+=8 {
        x,_:=le.get_f32(payload[i:],.Little)
        y,_:=le.get_f32(payload[i+4:],.Little)
        if !(x*x+y*y<=1.001) {return false}
    }
    count:=len(payload)/8-1
    next:=space(count)
    if len(next)!=count {return false}
    if resume {p.controls.knobs={min(payload[4],100),min(payload[5],100),1}}
    for &q,i in next {
        q.x,_=le.get_f32(payload[8+8*i:],.Little)
        q.y,_=le.get_f32(payload[12+8*i:],.Little)
    }
    notes=next
    selected,undo_count=-1,0
    return true
}

apply_asset :: proc(h:fe.Host) {
    size,err:=fe.file_size(h,"mnt/pin/shared.fgs1")
    head:=max(len(notes),undo_count)*size_of(Point)
    if err!=nil || size==0 || size>u32(int(max(i32))-head) {return}
    base:=cast([^]byte)fe_wasm_arena(u32(head)+size)
    if base==nil {return}
    bytes,e:=fe.read_file(h,"mnt/pin/shared.fgs1",base[head:][:size])
    if e==nil && len(bytes)==int(size) && decode(bytes,false) {refresh_points()}
}

load :: proc(h:fe.Host)->fe.Error {
    selected,revision,resume_phase,authored=-1,1,0,0
    notes,undo_count=nil,0
    size,err:=fe.file_size(h,"mnt/resume/state.fgs1")
    if err==nil && size>=audio.DOT_HEADER+8 && size%8==0 && size<=u32(max(i32)) {
        base:=cast([^]byte)fe_wasm_arena(size)
        if base==nil {return .No_Memory}
        bytes,e:=fe.read_file(h,"/mnt/resume/state.fgs1",base[:size])
        if e!=nil || len(bytes)!=int(size) || !decode(bytes,true) {return .Invalid}
    } else {
        // Import legacy columns once. Newly placed points never snap.
        for bits,i in p.controls.pattern {
            for j in 0..<4 {
                if bits&(1<<uint(j))!=0 && !add(v.polar_point(i,len(p.controls.pattern))*(0.28+0.21*f32(j))) {return .No_Memory}
            }
        }
    }
    return .None
}

save :: proc(out:[^]byte,cap:u32)->i32 {
    n:=cp.begin_array(out,cap,8,u32(len(notes)+1),record[:])
    if n<0 {return n}
    payload:=out[audio.DOT_HEADER:n]
    le.put_u32(payload,.Little,audio.DOT_TAG)
    payload[4],payload[5]=p.controls.knobs.x,p.controls.knobs.y
    for q,i in notes {
        le.put_f32(payload[8+i*8:],.Little,q.x)
        le.put_f32(payload[12+i*8:],.Little,q.y)
    }
    return n
}

commit :: proc() {
    authored+=1
    refresh_points()
}

refresh_points :: proc() {
    revision+=1
    resume_phase=p.phase if p.controls.enabled else 0
    p.dirty=true
}

random :: proc()->f32 {
    seed=seed*1664525+1013904223
    return f32(seed>>8)/16777216
}

press :: proc(at:Point) {
    selected=-1
    layout:=knobs()
    if panel.grab(&p,at,layout[:]) {return}
    if at.y>=p.size.y-37 {
        x:=at.x/p.size.x
        if x<0.36 {p.controls.enabled=!p.controls.enabled;resume_phase=0;return}
        if x<0.72 {
            for &q in notes {
                angle:=random()*2*math.PI
                q=Point{math.sin(angle),-math.cos(angle)}*(0.1+0.86*math.sqrt(random()))
            }
        } else if len(notes)==0 {
            notes=space(undo_count)
            undo_count=0
        } else {
            undo_count=len(notes)
            notes=nil
        }
        commit()
        return
    }
    q:=(at-center())/radius()
    best:=100/(radius()*radius())
    for z,i in notes {
        d:=z-q
        dist:=d.x*d.x+d.y*d.y
        if dist<best {selected,best=i,dist}
    }
    new_note,moving=selected<0,false
    if new_note && q.x*q.x+q.y*q.y<=1 && add(q) {selected=len(notes)-1}
}

gesture :: proc(at:Point,kind,buttons:u32) {
    if selected<0 {return}
    if kind==0 && buttons&1!=0 && (moving || abs(at.x-p.origin.x)+abs(at.y-p.origin.y)>3) {
        moving=true
        q:=(at-center())/radius()
        notes[selected]=q/max(1,math.sqrt(q.x*q.x+q.y*q.y))
        p.dirty=true
    }
    if kind==2 || kind==4 {
        if kind==2 && !moving && !new_note {
            notes[selected]=notes[len(notes)-1]
            notes=notes[:len(notes)-1]
        }
        selected=-1
        commit()
    }
}
