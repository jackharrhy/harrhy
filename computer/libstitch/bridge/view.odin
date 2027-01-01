package main
import "base:runtime"
import "base:intrinsics"
import p "../../sdk/odin/pattern"

palette := p.grid_style()

@(export)
st_palette :: proc "c"(out: ^p.Grid_Style) {
    out^ = palette
}

View :: struct {
    order,row,lane,field,first,bank,octave,instrument:i32,
    rows,orders,lanes,instruments,playing,bpm:i32,
}
Emit :: #type proc "c"(rawptr,i32,i32,i32,i32,u32,[^]u8,i32)
Target :: struct {ptr:rawptr, emit:Emit}
send :: proc(ctx:rawptr,x,y,w,h:int,ink:u32,label:string) {
    t:=cast(^Target)ctx
    t.emit(t.ptr,i32(x),i32(y),i32(w),i32(h),ink,raw_data(label),i32(len(label)))
}
cursor :: proc(v:^View)->p.Cursor {return {int(v.row),int(v.lane),p.Field(clamp(v.field,0,4))}}
info :: proc(d:^Project,v:^View) {
    if st_sampled(d)!=0 {v.field=clamp(v.field,0,4);sample_info(d,v);return}
    v.field=clamp(v.field,0,2)
    q:=&d.score
    v.rows,v.orders,v.lanes,v.instruments=i32(q.rows),i32(q.orders),i32(q.lanes),i32(q.instruments)
    v.bpm=i32(q.hz) if q.divisor==15 else 0
    v.first=clamp(v.first,0,v.rows-1)
    v.bank=clamp(v.bank,0,v.lanes-1)
    v.lane=clamp(v.lane,0,v.lanes-1)
    v.row=clamp(v.row,0,v.rows-1)
    v.order=clamp(v.order,0,v.orders-1)
    v.instrument=clamp(v.instrument,0,v.instruments-1)
    frames:=intrinsics.atomic_load(&d.frames)
    v.playing= -1
    if intrinsics.atomic_load(&d.playing)!=0 {
        v.playing=i32(frames*u64(q.hz)/u64(48000*q.divisor*q.speed)%u64(q.rows*q.orders))
    }
}
window :: proc(d:^Project,v:^View,width,height:i32)->p.Window {
    return {int(width),int(height),36,24,int(v.first),int(v.bank),int(v.order),cursor(v),int(v.playing),st_sampled(d)!=0}
}
@(export)
st_info :: proc "c"(d:^Project,v:^View) {
    context=runtime.default_context()
    info(d,v)
}
@(export)
st_draw :: proc "c"(d:^Project,v:^View,width,height:i32,ptr:rawptr,emit:Emit) {
    context=runtime.default_context()
    info(d,v)
    t:=Target{ptr,emit}
    if st_sampled(d)!=0 {sample_grid(d,window(d,v,width,height),{&t,send});return}
    p.draw_tracker({&t,send},window(d,v,width,height),&d.score,palette)
}
@(export)
st_point :: proc "c"(d:^Project,v:^View,width,height,x,y:i32)->i32 {
    context=runtime.default_context()
    info(d,v)
    c,ok:=p.hit(window(d,v,width,height),&d.score,int(x),int(y))
    if !ok {return 0}
    v.lane,v.row,v.field=i32(c.lane),i32(c.row),i32(c.field)
    return 1
}
@(export)
st_type :: proc "c"(d:^Project,v:^View,ch:i32)->i32 {
    context=runtime.default_context()
    if ch==0 {d.entry={};return -4}
    c:=cursor(v)
    if st_sampled(d)==0 && ch!='=' && ch!='+' {c.field=.Pitch}
    key,ok:=p.type_key(&d.entry,c,int(v.order),int(v.octave),int(ch))
    if ok {return i32(key)}
    if d.entry.pending!=0 {return -5}
    return -4
}

@(export)
st_edit :: proc "c"(d:^Project,v:^View,key:i32)->i32 {
    context=runtime.default_context()
    info(d,v)
    if st_sampled(d)!=0 && len(d.xm.data)==0 {return 0}
    if st_sampled(d)!=0 {return i32(xm_edit(d,v,key))}
    if v.field<0 || v.field>2 {return 0}
    if !p.stamp(&d.score,int(v.order),cursor(v),int(key),int(v.octave),int(v.instrument)) {return 0}
    return i32(publish(d))
}
@(export)
st_replace :: proc "c"(d:^Project,src:[^]u8,count:u32)->i32 {
    context=runtime.default_context()
    if src==nil || count<1 {return 0}
    if d.graph==nil && len(d.xm.data)>0 {return i32(load_view_xm(d,src[:count]))}
    if st_sampled(d)!=0 && len(d.xm.data)==0 {return 0}
    if st_sampled(d)!=0 {return i32(load_xm(d,src[:count]))}
    if count>p.MAX_BYTES {return 0}
    q:p.Score
    if !p.decode(&q,src[:count]) {return 0}
    copy(d.buffer[:],src[:count])
    if !p.decode(&d.score,d.buffer[:count]) {return 0}
    return i32(publish(d))
}
@(export)
st_macro :: proc "c"(d:^Project,inst,index,level:i32)->i32 {
    context=runtime.default_context()
    if st_sampled(d)!=0 || inst<0 || inst>=i32(d.score.instruments) {return -1}
    a:=p.macro(&d.score,int(inst))
    if index<0 || index>=i32(len(a)) {return -1}
    if level>=0 && level<=15 && a[index]!=u8(level) {
        a[index]=u8(level)
        if !publish(d) {return -1}
    }
    return i32(a[index])
}
@(export)
st_tempo :: proc "c"(d:^Project,bpm:i32)->i32 {
    context=runtime.default_context()
    if bpm<1 || bpm>255 || d.score.divisor!=15 {return 0}
    d.score.hz=int(bpm)
    d.score.data[7]=u8(bpm)
    return i32(publish(d))
}
@(export)
st_rewind :: proc "c"(d:^Project) {
    context=runtime.default_context()
    d.origin=0
    st_play(d,0)
    _=publish(d,true)
}
@(export)
st_lane :: proc "c"(d:^Project,i:i32,bus,voice:^i32) {
    context=runtime.default_context()
    if i<0 || i>=i32(d.score.lanes) {return}
    if st_sampled(d)!=0 {bus^,voice^=3,i;return}
    bus^,voice^=i32(d.score.buses[i]),i32(d.score.voices[i])
}

// The host stops its callback before cueing. Start a clean audition, with
// the document's initial tempo and no effect state from previous patterns.
@(export)
st_cue :: proc "c"(d:^Project,order:i32)->i32 {
    context=runtime.default_context()
    if d.graph==nil || st_sampled(d)==0 || order<0 || order>=i32(d.score.orders) || intrinsics.atomic_load(&d.playing)!=0 {return 0}
    d.origin=int(order)
    return i32(publish(d,true))
}
