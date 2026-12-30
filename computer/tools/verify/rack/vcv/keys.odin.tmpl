lit:u32
refresh :: proc(h:fe.Host) {
    buf:[4]u8
    data,err:=fe.read_file(h,"/mnt/pin/monitor",buf[:])
    if err!=.None || len(data)!=4 {return}
    mask:=u32(data[0])|u32(data[1])<<8|u32(data[2])<<16
    if mask!=lit {lit=mask; p.dirty=true}
}

press :: proc(at:panel.Point) {
    panel.select(&p,at,0,0)
    if !p.controls.enabled {lit=0}
}

paint :: proc(b:v.Canvas) {
    w,h:=(p.size.x-20)/10,p.size.y-88
    white,black:="ASDFGHJKL;","WETYUOP"
    sharps:=[7]int{1,3,6,8,10,13,15}
    for pitch,i in ([10]int{0,2,4,5,7,9,11,12,14,16}) {
        x:=10+w*f32(i)
        ink:=panel.HOT if lit&(1<<uint(pitch))!=0 else u32(0xffd6dddf)
        v.rect(b,x,10,w-1,h,ink)
        panel.label(&p,b,{x+w*0.5,h-3},white[i:i+1],panel.PAPER)
    }
    for index,i in ([7]int{1,2,4,5,6,8,9}) {
        pitch:=sharps[i]
        x:=10+w*f32(index)
        ink:u32=panel.INK if lit&(1<<uint(pitch))!=0 else panel.PAPER
        v.rect(b,x-w*0.32,10,w*0.64,h*0.58,ink)
        panel.label(&p,b,{x,h*0.58-2},black[i:i+1],panel.PAPER if ink==panel.INK else u32(0xffffffff))
    }
    panel.label(&p,b,{p.size.x*0.5,p.size.y-60},"Z X octave   SPACE hold")
    panel.button(&p,b,"Disarm","Arm MIDI + keys")
}
