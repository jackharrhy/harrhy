package vector

// FAX1 stores matched quadratic outlines in quarter design units. The two
// small axis tables include the source font's non-linear avar mapping.
variable_face :: proc(src: []byte, weight, optical: int, work: []u64, dst: []byte) -> []byte {
    if len(src)<40 || string(src[:4])!="FAX1" {return nil}
    em, glyphs, n := word(src,4),word(src,8),int(word(src,12))
    high, low_pt, high_pt := int(word(src,16)),int(word(src,20)),int(word(src,24))
    if em==0 || (n!=3 && n!=6) || high<400 || high>1000 || low_pt<1 || high_pt<low_pt || high_pt>255 {return nil}
    at:=40+4*(high-99+high_pt-low_pt+1)
    if len(src)<at {return nil}
    w:=scalar(src,40+4*(clamp(weight,100,high)-100))
    t:=scalar(src,40+4*(high-99+clamp(optical,low_pt,high_pt)-low_pt)) if n==6 else f32(0)
    weights:=[6]f32{}
    for i in 0..<2 {
        blend:=1-t if i==0 else t
        weights[i*3+1]=(1-abs(w))*blend
        weights[i*3+(0 if w<0 else 2)]=abs(w)*blend
    }
    b:=begin_font(raw_data(work),u32(len(work)*8))
    if b==nil {return nil}
    scale:=1/f32(em)
    font_metrics(b,scalar(src,28)*scale,scalar(src,32)*scale,scalar(src,36)*scale)
    for _ in 0..<glyphs {
        if len(src)-at<8+4*n {return nil}
        cp,count:=word(src,at),word(src,at+4)
        at+=8
        advance:f32
        for k in 0..<n {
            advance+=scalar(src,at)*weights[k]
            at+=4
        }
        shape_begin(b,0)
        bearing:=f32(em)
        for _ in 0..<count {
            if at>=len(src) {return nil}
            op:=src[at]
            at+=1
            if op==3 {close_path(b);continue}
            if op>2 {return nil}
            points:[2][2]f32
            for &point in points[:2 if op==2 else 1] {
                if len(src)-at<4*n {return nil}
                for k in 0..<n {
                    xy:=word(src,at)
                    point+=[2]f32{f32(i16(xy)), -f32(i16(xy>>16))}*weights[k]
                    at+=4
                }
                point*=scale*0.25
                bearing=min(bearing,point.x)
            }
            switch op {
            case 0: move_to(b,points[0].x,points[0].y)
            case 1: line_to(b,points[0].x,points[0].y)
            case 2: quad_to(b,points[0].x,points[0].y,points[1].x,points[1].y)
            }
        }
        glyph_metric(b,cp,shape_end(b),advance*scale,0 if count==0 else bearing)
    }
    if at!=len(src) {return nil}
    return finish(b,dst)
}
