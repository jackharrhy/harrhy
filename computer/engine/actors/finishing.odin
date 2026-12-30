// Parallel finishing in tool-tip space. A CAM export already includes tool
// compensation. Subdivide adjacent passes without offsetting a second time.
package actors

import "core:math"
import la "core:math/linalg"
import "../csg"

// Invert h = r - sqrt(r*r - s*s/4). Round down to whole encoder counts
// so rounding the positions of consecutive rows cannot widen the pitch.
@(private)
pitch_counts :: proc(radius, cusp, slope: f64) -> int {
    if !(cusp > 0 && cusp < radius) { return 0 }
    return int(math.floor(20*math.sqrt(cusp*(2*radius-cusp)/(1+slope*slope))))
}

@(private)
Pass :: struct {
    feed: []Tool_Move,
    along: int,
    reversed: bool,
    clearance: f64,
}

@(private)
encoder :: proc(x: f64) -> f64 { return math.round(x*10)/10 }

@(private)
point :: proc(row: Pass, i: int) -> [3]f64 {
    p := row.feed[len(row.feed)-1-i].target if row.reversed else row.feed[i].target
    return {encoder(p[row.along]),encoder(p[1-row.along]),encoder(p.z)}
}

// Recognise only isolated, straight scan lines bracketed by vertical
// approaches and retracts. A contour, drill, interruption or tool change
// breaks the run. Z zero here is the top of the blank.
@(private)
scan_line :: proc(moves: []Tool_Move) -> (Pass,bool) {
    if len(moves) < 4 { return {},false }
    first,last := moves[1],moves[len(moves)-2]
    start,end := moves[0],moves[len(moves)-1]
    if (first.tool != 0 && first.tool != 2) || first.rpm <= 1 || !start.rapid || !end.rapid ||
       min(start.target.z,end.target.z) < 0.1 { return {},false }
    row := Pass{feed=moves[1:len(moves)-1],clearance=max(start.target.z,end.target.z)}
    if first.target.x == last.target.x { row.along = 1 }
    row.reversed = first.target[row.along] > last.target[row.along]
    for m in moves {
        if m.tool != first.tool || m.radius != first.radius || m.rpm != first.rpm { return {},false }
    }
    for k in 0..<2 {
        if encoder(start.target[k]) != encoder(first.target[k]) ||
           encoder(end.target[k]) != encoder(last.target[k]) { return {},false }
    }
    for _,i in row.feed {
        p := point(row,i)
        if p.y != point(row,0).y || p.z > 0 || i > 0 && p.x <= point(row,i-1).x { return {},false }
    }
    return row,true
}

@(private)
height :: proc(row: Pass, i: ^int, x: f64) -> (f64,f64) {
    for i^+2 < len(row.feed) && point(row,i^+1).x <= x { i^ += 1 }
    a,b := point(row,i^),point(row,i^+1)
    return a.z+(b.z-a.z)*(x-a.x)/(b.x-a.x),b.x
}

// Merge the two ordered sets of breakpoints. Never extrapolate a pass
// past either boundary, bridge a gap wider than the cutter, or infer a
// ramp down a cliff beside a pocket.
@(private)
between :: proc(a,b: Pass, cusp: f64, dst: []Tool_Move) -> (int,string) {
    tool,other := a.feed[0],b.feed[0]
    if tool.tool != 0 || other.tool != 0 || a.along != b.along || tool.radius != other.radius || tool.rpm != other.rpm { return 0,"" }
    start := max(point(a,0).x,point(b,0).x)
    end := min(point(a,len(a.feed)-1).x,point(b,len(b.feed)-1).x)
    y := point(a,0).y
    width := point(b,0).y-y
    gap := int(math.round(abs(width)*10))
    if start >= end || gap == 0 || abs(width) >= 2*tool.radius { return 0,"" }
    knots := make([dynamic][3]f64,0,len(a.feed)+len(b.feed))
    defer delete(knots)
    ia,ib := 0,0
    slope := 0.0
    x := start
    for {
        za,next_a := height(a,&ia,x)
        zb,next_b := height(b,&ib,x)
        slope = max(slope,min(1,abs((za-zb)/width)))
        append(&knots,[3]f64{x,za,zb})
        if x == end { break }
        x = min(next_a,next_b)
    }
    pitch := pitch_counts(tool.radius,cusp,slope)
    if pitch == 0 { return 0,"cusp below encoder resolution or outside tool range" }
    divisions := (gap+pitch-1)/pitch
    n := 0
    for j in 1..<divisions {
        if n+len(knots)+2 > len(dst) { return 0,"finishing passes exceed socket ROM" }
        t := math.round(f64(j*gap)/f64(divisions))/f64(gap)
        reverse := a.reversed != (j%2 == 1)
        for _,i in knots {
            p := knots[len(knots)-1-i] if reverse else knots[i]
            m := tool
            if i > 0 { m.feed = min(a.feed[1].feed,b.feed[1].feed) }
            m.target[a.along],m.target[1-a.along] = p.x,encoder(y+t*width)
            z := p.y+t*(p.z-p.y)
            if abs(p.y-p.z) > abs(width) { z = max(p.y,p.z) }
            m.target.z = encoder(z)
            dst[n+1+i] = m
        }
        last := n+len(knots)+1
        dst[n],dst[last] = dst[n+1],dst[last-1]
        dst[n].rapid,dst[last].rapid = true,true
        dst[n].target.z,dst[last].target.z = max(a.clearance,b.clearance),max(a.clearance,b.clearance)
        n = last+1
    }
    return n,""
}

// Fit a flat-ended waterline to a circle by least squares in local XY.
// Require one winding, consistent direction and agreement at every knot.
// Check the distance to each encoded chord, including the rounding of
// the new points, before making a second lap at the same Z.
@(private)
finish_circle :: proc(path: []Tool_Move, allowance: f64, dst: []Tool_Move) -> (int,string) {
    if len(path) < 9 || path[0].target != path[len(path)-1].target { return 0,"" }
    loop := path[:len(path)-1]
    first := loop[0]
    if first.tool != 2 || first.rpm <= 1 || first.target.z > 0 { return 0,"" }
    mean: [2]f64
    for m in path {
        if m.rapid || m.tool != first.tool || m.radius != first.radius ||
           m.target.z != first.target.z || m.rpm != first.rpm { return 0,"" }
    }
    for m in loop { mean += m.target.xy }
    mean /= f64(len(loop))
    xx,xy,yy := 0.0,0.0,0.0
    rhs: [2]f64
    for m in loop {
        p := m.target.xy-mean
        xx += p.x*p.x
        xy += p.x*p.y
        yy += p.y*p.y
        rhs += p*la.dot(p,p)
    }
    det := xx*yy-xy*xy
    if det < 1e-8 { return 0,"" }
    center := mean + [2]f64{yy*rhs.x-xy*rhs.y,xx*rhs.y-xy*rhs.x}/(2*det)
    r := 0.0
    for m in loop { r += la.length(m.target.xy-center) }
    r /= f64(len(loop))
    if !(r >= first.radius && r <= 3200) { return 0,"" }
    sweep := 0.0
    for m,i in loop {
        a,b := m.target.xy-center,path[i+1].target.xy-center
        if abs(la.length(a)-r) > min(0.1,allowance) { return 0,"" }
        angle := math.atan2(a.x*b.y-a.y*b.x,la.dot(a,b))
        if abs(angle) > math.PI/3 || angle == 0 || angle*sweep < 0 { return 0,"" }
        sweep += angle
        // On a ray from the centre, the polygon crosses between the
        // chord's closest point and its furthest endpoint.
        u := [2]f64{encoder(m.target.x),encoder(m.target.y)}-center
        v := [2]f64{encoder(path[i+1].target.x),encoder(path[i+1].target.y)}-center
        edge := v-u
        if edge == {} || u.x*v.y*sweep <= u.y*v.x*sweep { return 0,"" }
        closest := u+edge*clamp(-la.dot(u,edge)/la.dot(edge,edge),0,1)
        if max(r-la.length(closest),la.length(u)-r)+0.071 > allowance { return 0,"" }
    }
    if abs(abs(sweep)-math.TAU) > 1e-5 { return 0,"" }
    steps := csg.arc_steps(r,sweep)
    if len(loop) >= steps { return 0,"" } // Already interpolated at the finishing pitch.
    if steps > len(dst) { return 0,"finishing passes exceed socket ROM" }
    dir := first.target.xy-center
    start := math.atan2(dir.y,dir.x)
    for j in 1..=steps {
        angle := start+sweep*f64(j)/f64(steps)
        dst[j-1] = path[1]
        dst[j-1].target.xy = center+[2]f64{math.cos(angle),math.sin(angle)}*r
    }
    dst[steps-1].target = first.target
    return steps,""
}

// Keep every source record in order. Generated strokes travel through
// the same FJOB encoder, controller and stock simulation as authored ones.
finish_program :: proc(src,dst: []Tool_Move, cusp: f64, arc_allowance: f64 = 0, square_steps := false) -> (int,string) {
    if !(cusp >= 0 && arc_allowance >= 0) { return 0,"invalid finishing allowance" }
    n,begin := 0,0
    previous: Pass
    for i := 0; i < len(src); {
        if !src[i].rapid { i += 1; continue }
        end := i+1
        for end < len(src) && !src[end].rapid { end += 1 }
        if end == len(src) { break }
        row,ok := scan_line(src[i:end+1])
        if cusp > 0 && ok && len(previous.feed) != 0 && begin == i {
            added,err := between(previous,row,cusp,dst[n:])
            if err != "" { return 0,err }
            n += added
        }
        if end+1-begin > len(dst)-n { return 0,"finishing passes exceed socket ROM" }
        n += copy(dst[n:],src[begin:end])
        if arc_allowance > 0 && src[i].target.z > 0 && src[end].target.z > 0 {
            added,err := finish_circle(src[i+1:end],arc_allowance,dst[n:len(dst)-1])
            if err != "" { return 0,err }
            n += added
        }
        dst[n] = src[end]
        n += 1
        previous = row
        begin,i = end+1,end+1
    }
    if len(src)-begin > len(dst)-n { return 0,"finishing passes exceed socket ROM" }
    n += copy(dst[n:],src[begin:])
    if square_steps { return square_shoulders(dst,n) }
    return n,""
}

// A raster across a counterbore can feed diagonally through its lip.
// On request, retract before crossing a steep step and plunge only
// after crossing it. Leave contours, explicit ramps and drills alone.
@(private)
square_shoulders :: proc(path: []Tool_Move, n: int) -> (int,string) {
    extra := 0
    insert := make([]bool,n)
    defer delete(insert)
    for i := 0; i < n; {
        if !path[i].rapid { i += 1; continue }
        stop := i+1
        for stop < n && !path[stop].rapid { stop += 1 }
        if stop == n { break }
        if _,ok := scan_line(path[i:stop+1]); ok {
            for k in i+2..<stop {
                delta := path[k].target-path[k-1].target
                run := la.length(delta.xy)
                if run <= path[k].radius && abs(delta.z) > 2*run {
                    insert[k] = true
                    extra += 1
                }
            }
        }
        i = stop
    }
    if n+extra > len(path) { return 0,"square steps exceed socket ROM" }
    end := n+extra
    for i := n-1; i >= 0; i -= 1 {
        m := path[i]
        path[i+extra] = m
        if insert[i] {
            extra -= 1
            p := path[i-1].target
            if m.target.z > p.z { m.target.xy = p.xy } else { m.target.z = p.z }
            path[i+extra] = m
        }
    }
    return end,""
}
