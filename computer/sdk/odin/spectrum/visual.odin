package spectrum

// Bucket extrema and bridge the previous column. The caller chooses
// display scale and ink. Handles both a rolling scope and an entire sample.
column :: proc(samples:[][2]f32,first,n,channel,i,width:int,gain:f32,last:^f32)->(f32,f32) {
        lo,hi:=f32(1),f32(-1)
        for j in i*n/width..<(i+1)*n/width {
            y:=clamp(samples[(first+j)%len(samples)][channel]*gain,-1,1)
            lo,hi=min(lo,y),max(hi,y)
        }
        if i>0 {
            if last^<lo { lo,last^=last^,lo }
            else if last^>hi { hi,last^=last^,hi }
            else { last^=(lo+hi)*0.5 }
        } else { last^=(lo+hi)*0.5 }
        return lo,hi
}

levels :: proc(a:^Analysis,out:^Bins,trace:[][2]f32,release:f32) {
    update(a,trace)
    for &level,i in out {level=max(a.bins[i],level*release)}
}
