package quality

// Quality only controls the internal 3D image. Even Low keeps the same
// lighting model, native output coordinates and full-resolution UI.
Quality :: enum { Auto, Low, Medium, High }

Resolution :: struct {
    mode: Quality,
    output: [2]u32,
    step, count, changes: u32,
    total: f64,
    fast_windows: u32,
}

scene_extent :: proc(r: ^Resolution, mode: Quality, output: [2]u32) -> [2]u32 {
    if r.output!=output || r.mode!=mode { r^={output=output,step=12,mode=mode} }
    switch mode {
    case .High: r.step=12
    case .Medium: r.step=10
    case .Low: r.step=8
    case .Auto:
    }
    size:=(output*r.step+6)/12
    for &axis in size { axis=max(1,axis) }
    return size
}

// Samples span the main geometry pass through tone mapping. Leave part of
// the 60 Hz budget for the other views, upscaling and desktop composition.
observe_scene :: proc(r: ^Resolution, ms: f64) {
    if !(ms>0) || r.step==0 { return }
    r.total+=min(ms,40)
    r.count+=1
    if r.count<6 { return }
    average:=r.total/f64(r.count)
    r.count,r.total=0,0
    next:=r.step
    // Predict the cost at the next larger pixel count before stepping up.
    ratio:=f64(r.step+1)/f64(r.step)
    if average>14.5 && r.step>8 {
        next-=1
    } else if r.step<12 && average*ratio*ratio<13 {
        r.fast_windows+=1
        if r.fast_windows<3 { return }
        next+=1
    }
    r.fast_windows=0
    if next!=r.step { r.step=next; r.changes+=1 }
}
