package vector

// Integer edges in local display pixels. Use the same cell for input and ink.
Cell :: struct { x, y, w, h: int }

cell :: proc(area: Cell, cols, rows, col, row: int, gap := 1) -> Cell {
    if col < 0 || row < 0 || col >= cols || row >= rows || gap < 0 { return {} }
    w := area.w - (cols-1)*gap
    h := area.h - (rows-1)*gap
    if w < cols || h < rows { return {} }
    x, y := col*w/cols, row*h/rows
    return {area.x+x+col*gap, area.y+y+row*gap, (col+1)*w/cols-x, (row+1)*h/rows-y}
}

contains :: proc(r: Cell, x,y: int) -> bool {
    return x >= r.x && y >= r.y && x < r.x+r.w && y < r.y+r.h
}

fill_cell :: proc(b: Canvas, r: Cell, ink: u32) {
    rect(b,f32(r.x),f32(r.y),f32(r.w),f32(r.h),ink)
}

// Caller owns peak hold and decay. A one-pixel gap never erases the leading edge.
meter :: proc(b: Canvas, r: Cell, level: f32, ink, track: u32, peak: f32 = -1) {
    if r.w <= 0 || r.h <= 0 { return }
    fill_cell(b,r,track)
    amount := int(clamp(level,0,1)*f32(r.w)+0.5)
    fill_cell(b,{r.x,r.y,amount,r.h},ink)
    if r.w >= 48 && r.h >= 4 {
        for i in 1..<8 {
            at := i*r.w/8
            if at+1 < amount { fill_cell(b,{r.x+at,r.y,1,r.h},track) }
        }
    }
    if peak > level && peak >= 0 {
        x := int(min(peak,1)*f32(r.w-1)+0.5)
        fill_cell(b,{r.x+x,r.y,1,r.h},ink)
    }
}
