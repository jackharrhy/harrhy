package vector

import "core:math"

// All coordinates are local pixels. The caller owns capture, values and undo.
dial_value :: proc(start,dx,dy,travel:f32) -> f32 {
    if travel<=0 { return start }
    return clamp(start+(dx-dy)/travel,0,1)
}

dial_point :: proc(t:f32) -> [2]f32 {
    angle:=(clamp(t,0,1)-0.5)*(math.PI*1.5)
    return {math.sin(angle),-math.cos(angle)}
}

knob :: proc(b:Canvas, center:[2]f32,r,value:f32,ink,track:u32) {
    last:=center+dial_point(0)*r
    for i in 1..=32 {
        p:=center+dial_point(f32(i)/32)*r
        segment(b,last.x,last.y,p.x,p.y,max(1,r*0.15),ink if f32(i)<=value*32 else track)
        last=p
    }
    d:=dial_point(value)*r
    a,z:=center+d*0.15,center+d*0.72
    segment(b,a.x,a.y,z.x,z.y,max(1,r*0.1),ink)
}

// Draw a channel from a circular history. Bucket extrema retain narrow peaks
// when many samples are visible in one pixel column.
trace :: proc(b:Canvas, box:[4]f32, samples:[][2]f32, next,channel,count:int, gain:f32, ink:u32, columns:=max(int)) {
    n:=min(count,len(samples))
    w:=min(int(box[2]),n,columns,int(space(b)))
    if w<=0 || box[3]<=0 || channel<0 || channel>1 || next<0 || next>=len(samples) { return }
    dx:=box[2]/f32(w)
    first:=next+len(samples)-n
    h:=box[3]*0.5
    mid:=box[1]+h
    last: f32
    for i in 0..<w {
        lo,hi:=f32(1),f32(-1)
        for j in i*n/w..<(i+1)*n/w {
            y:=clamp(samples[(first+j)%len(samples)][channel]*gain,-1,1)
            lo,hi=min(lo,y),max(hi,y)
        }
        if i>0 {
            if last<lo { lo,last=last,lo }
            else if last>hi { hi,last=last,hi }
            else { last=(lo+hi)*0.5 }
        } else { last=(lo+hi)*0.5 }
        rect(b,box.x+f32(i)*dx,mid-hi*h,dx,max(1,(hi-lo)*h),ink)
    }
}

polar_point :: proc(step,steps:int) -> [2]f32 {
    a:=2*math.PI*f32(step)/f32(steps)
    return {math.sin(a),-math.cos(a)}
}

polar_hit :: proc(p:[2]f32, steps,rings:int,inner,spacing,slop:f32) -> (int,int,bool) {
    best:=slop*slop
    a,b: int
    for i in 0..<steps {
        d:=polar_point(i,steps)
        for j in 0..<rings {
            diff:=p-d*(inner+spacing*f32(j))
            dist:=diff.x*diff.x+diff.y*diff.y
            if dist<best { a,b,best=i,j,dist }
        }
    }
    return a,b,best<slop*slop
}

circle :: proc(b:Canvas,center:[2]f32,radius,width:f32,ink:u32) {
    n:=clamp(int(radius*0.7),16,96)
    a:=center+[2]f32{0,-radius}
    for j in 1..=n {
        z:=center+polar_point(j,n)*radius
        segment(b,a.x,a.y,z.x,z.y,width,ink)
        a=z
    }
}

disc :: proc(b:Canvas,shape:u32,center:[2]f32,radius:f32,ink:u32) {
    instance(b,0,shape,center.x,center.y,radius,0,0,radius,ink)
}
