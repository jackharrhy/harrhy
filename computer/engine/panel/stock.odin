package panel

import "core:math"
import "../../core/kv3"

// Rectangular blanks from one parent sheet. A pass uses one orientation.
// Dimensions are drawing millimetres, before placement scale or machining.
Cut_Plan :: struct {
    across, along: int,
    turned: bool,
    origin: string,
}

sheet_plan :: proc(part, product: kv3.Document) -> (Cut_Plan, string) {
    s := kv3.get(product,0,"settings")
    if kv3.text(product,0,"kind")!="stock" || s<0 { return {}, "expected stock definition" }
    mat := kv3.text(product,s,"stock_mat")
    if mat=="" || mat!=kv3.text(part,0,"stock_mat") { return {}, "stock material mismatch" }
    origin := kv3.text(product,s,"origin")
    if origin!="purchased" && origin!="manufactured" && origin!="harvested" { return {}, "unknown stock origin" }
    grain := kv3.text(product,s,"grain")
    if grain!="x" && grain!="none" { return {}, "unknown grain direction" }
    length,l := kv3.as_number(product,kv3.get(product,s,"length_mm"))
    width,w := kv3.as_number(product,kv3.get(product,s,"width_mm"))
    kerf,k := kv3.as_number(product,kv3.get(product,s,"kerf_mm"))
    if !l || !w || !k || !(length>0 && width>0 && kerf>=0) { return {}, "invalid sheet dimensions or kerf" }
    i := kv3.get(part,0,"stock_mm")
    if i<0 || part[i].kind!=.Vec3 { return {}, "missing blank dimensions" }
    blank := part[i].value.vector
    if !(blank.x>0 && blank.y>0 && blank.z>0) { return {}, "invalid blank dimensions" }
    gauges := kv3.get(product,s,"gauges_mm")
    if gauges<0 || product[gauges].kind!=.Array { return {}, "missing stock gauges" }
    found := false
    for j:=gauges+1; j<product[gauges].next; j=product[j].next {
        gauge,valid := kv3.as_number(product,j)
        if !valid || !(gauge>0) { return {}, "invalid gauge" }
        if gauge==blank.y { found=true }
    }
    if !found { return {}, "blank thickness unavailable" }
    best: Cut_Plan
    for turned in ([2]bool{false,true}) {
        if turned && grain=="x" { break }
        x,z := blank.x,blank.z
        if turned { x,z=z,x }
        if x>length || z>width { continue }
        a := math.floor((length+kerf)/(x+kerf))
        b := math.floor((width+kerf)/(z+kerf))
        if !(a>=1 && b>=1 && a*b<f64(max(int))) { return {}, "invalid sheet yield" }
        if int(a)*int(b)>best.along*best.across { best={int(b),int(a),turned,origin} }
    }
    if best.along==0 { return {}, "blank exceeds usable sheet in allowed orientations" }
    return best,""
}
