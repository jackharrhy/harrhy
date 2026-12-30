package faceplate

// Front face at Z=0. The blank extends behind the panel and the inserts
// project towards +Z. Extra width stays in the two end margins.
Plate :: struct {
    width: f64,
    bays: int,
}

PITCH :: 0.3
EDGE :: 0.02
ROWS :: 4
HEIGHT :: 0.44
DEPTH :: 0.025

plate :: proc(width: f64) -> (Plate, bool) {
    if !(width >= PITCH + 2*EDGE) { return {}, false }
    count := int((width-2*EDGE)/PITCH)
    if f64(count+1)*PITCH + 2*EDGE <= width { count += 1 }
    return Plate{width,count}, true
}

Insert :: struct {
    pos, size: [3]f64,
}

// Order from the bottom left, so adjacent rows form a level meter.
insert :: proc(p: Plate, i: int) -> Insert {
    x := (f64(i%p.bays)-f64(p.bays-1)*0.5)*PITCH
    y := (f64(i/p.bays)-f64(ROWS-1)*0.5)*0.09
    return {{x,y,0.0065},{0.258,0.052,0.013}}
}
