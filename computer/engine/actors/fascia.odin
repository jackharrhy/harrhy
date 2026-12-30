package actors

import "core:math"
import "../../core/kv3"
import "../archive"
import "../props"
import "../source"

// Front coordinates are in metres, +Z out of the enclosure. The caller
// owns the draw channel so rails, moving inserts and doors move separately.
@(private)
rim :: proc(c: Cabinet, owner: u32, center: Point, opening: [2]f64, edge, height: f64, paint: Point) {
    for sign in ([2]f64{-1,1}) {
        y := sign*(opening.y+edge)/2
        x := sign*(opening.x+edge)/2
        props.block(c.builder,owner,place(c,center+Point{0,y,0}),{opening.x+2*edge,edge,height},paint,c.rotation)
        props.block(c.builder,owner,place(c,center+Point{x,0,0}),{edge,opening.y,height},paint,c.rotation)
    }
}

@(private)
button :: proc(c: Cabinet, owner: u32, base: Point, r,h: f64, paint: Point) {
    dst := props.batch(c.builder,owner)
    n := source.rotate(props.Z,c.rotation)
    top := place(c,base)+n*h
    last := source.rotate(props.X,c.rotation)
    for i in 1..=20 {
        a := math.PI*f64(i)/10
        next := source.rotate({math.cos(a),math.sin(a),0},c.rotation)
        l,u := top+last*r,top+next*r
        props.quad(dst,{l-n*h,u-n*h,u,l},props.unit(last+next),paint*0.72)
        props.quad(dst,{top,l,u,top},n,paint)
        last = next
    }
}

@(private)
fasteners :: proc(c: Cabinet, owner: u32, center: Point, spacing: [2]f64, r: f64) {
    // Flush slotted heads share the case batch. No hidden sides or backs.
    dst := props.batch(c.builder,owner)
    for x in ([2]f64{-0.5,0.5}) {
        for y in ([2]f64{-0.5,0.5}) {
            p := center+Point{x*spacing.x,y*spacing.y,0}
            props.plaque(dst,place(c,p),c.rotation,1.72*r,1.72*r,{0.49,0.51,0.49})
            props.plaque(dst,place(c,p+props.Z*r*0.06),c.rotation,1.24*r,0.27*r,{0.07,0.08,0.09})
        }
    }
}

// A drawing-backed exhibit uses the same top-face origin as the router.
// Screen glass is unpowered. Only live boards may submit display images.
@(private)
exhibit_panel :: proc(src: Input, c: Cabinet, drawing: int, scale: f64) -> string {
    d := src.rule
    size,ok := vector(d,"stock_mm",drawing)
    if !ok || !(min(size.x,size.y,size.z,scale)>0) { return "invalid exhibit drawing size" }
    surface := drawing_surface(src,drawing)
    front := Point{0,0,size.y*scale}
    seat := archive.Mount{origin=cast([3]f32)place(c,front),size=cast([3]f32)(size.xzy*10)}
    for axis,i in ([3]Point{props.X,props.Z,-props.Y}) {
        seat.basis[i] = cast([3]f32)(source.rotate(axis,c.rotation)*(scale/10))
    }
    depth := seat.size.z if surface.tile & archive.UV_FINISH != 0 else 0
    if err := machined(props.batch(c.builder,0,surface.tile),d,drawing,seat,surface.tint,depth); err != "" { return err }
    ink := Point{0.055,0.065,0.075}
    for group in ([3]string{"displays","sockets","controls"}) {
        for item in source.elements(d,group) {
            pos := kv3.get(item,0,"pos_mm")
            if pos < 0 || item[pos].kind != .Vec2 { return "missing fascia position" }
            xy := item[pos].value.vector.xy
            at := front+Point{xy.x,-xy.y,0}*scale
            color := ink
            if k := kv3.get(item,0,"color"); k >= 0 && item[k].kind == .Color { color = item[k].value.vector.xyz }
            h := scale*source.number(item,"h_mm",1)
            if !(h>0) { return "invalid control height" }
            switch kv3.text(item,0,"kind") {
            case "circle":
                r := scale*source.number(item,"r_mm",0)
                if !(r>0) { return "invalid button radius" }
                button(c,0,at,r,h,color)
            case "dpad":
                span := scale*source.number(item,"span_mm",0)
                arm := scale*source.number(item,"arm_mm",0)
                if !(span>arm && arm>0) { return "invalid cross dimensions" }
                part(c,at+props.Z*h/2,{span,arm,h},color)
                for sign in ([2]f64{-1,1}) {
                    part(c,at+Point{0,sign*(span+arm)/4,h/2},{arm,(span-arm)/2,h},color)
                }
            case:
                k := kv3.get(item,0,"size_mm")
                if k < 0 || item[k].kind != .Vec2 { return "missing fascia size" }
                extent := item[k].value.vector.xy*scale
                if !(min(extent.x,extent.y)>0) { return "invalid fascia size" }
                if group == "displays" {
                    rim(c,0,at,extent,scale*2,scale*2,ink)
                    at.z -= scale*1.5
                }
                if group == "sockets" { at.z -= scale*source.number(item,"depth_mm",0) }
                part(c,at+props.Z*h/2,{extent.x,extent.y,h},color)
            }
        }
    }
    fasteners(c,0,front,(size.xz-18)*scale,scale*2.4)
    return ""
}
