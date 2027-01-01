package actors

import "core:math"
import "core:strings"
import "../../core/kv3"
import "../props"
import "../archive"
import "../source"

// The projected aperture has a visual inset. Travel and warp triggers
// always keep the unmodified volume, independent of the face direction.
portal :: proc(a: ^Actor, b: ^props.Builder, d: kv3.Document, external: bool) -> string {
	lo,hi,ok := bounds(d)
	show := kv3.text(d,0,"mat") != "trigger"
	if !ok && (show || !external) { return "missing portal bounds" }
	if !external {
		a.lo,a.hi = lo,hi
		if dest,warp := vector(d,"dest_pos"); warp {
			a.kind,a.axis = .Warp,dest
			keep := "keep_velocity" if kv3.get(d,0,"keep_velocity") >= 0 else "preserve_velocity"
			a.flags = u32(kv3.get(d,0,"dest_yaw") >= 0) | u32(source.flag(d,keep,false))<<1
			a.rate = source.number(d,"dest_yaw",0)*(math.PI/180)
			a.low = source.number(d,"min_exit_speed",0)
		} else {
			a.kind = .Travel
			a.target = kv3.text(d,0,"target_map")
			a.mode = kv3.text(d,0,"target_mode")
			a.role = kv3.text(d,0,"target_role")
			if a.target == "" { return "portal has no destination" }
		}
	}
	if !show { return "" }
	size := hi-lo
	angle,both := portal_orientation(d,size)
	w,depth := size.x,size.z
	if abs(angle) == 90 { w,depth = depth,w }
	tint := Point{0.10,0.68,0.62}
	if i := kv3.get(d,0,"color"); i >= 0 && d[i].kind == .Color { copy(tint[:],d[i].value.vector[:3]) }
	dst := props.batch(b,props.PORTAL_MESH)
	offset := 0.004 if both else depth*0.5-PORTAL_INSET
	for i in 0..=int(both) {
		rot := Point{0,angle+180*f64(i),0}
		center := lo+size*0.5+source.rotate(props.Z,rot)*offset
		props.plaque(dst,center,rot,max(w,0.25),max(size.y,0.25),tint)
	}
	return ""
}

display :: proc(b: ^props.Builder, d: kv3.Document) -> ([4]f64,string) {
	p,ok := position(d)
	if !ok { return {},"bad screen" }
	s,valid := vector(d,"size")
	if !valid { return {},"bad display extent" }
	w,h := s.x,s.y
	if w <= 0 || h == 0 || abs(w/h-1.6) > 0.001 { return {},"expected a single 16:10 screen" }
	props.label(b,0,p-Point{0,0,0.009},{},{w*0.68,h*0.115},"DISPLAY 0   /   UNPLUGGED",{0.72,0.78,0.8})
	image:=props.batch(b,0,archive.INPUT_IMAGE)
	image.input="mnt/display/main"
	props.plaque(image,p,{},w,h,{1,1,1})
	return {p.x,p.y,p.z,w},""
}

PORTAL_INSET :: 0.48

portal_orientation :: proc(d: kv3.Document,size: Point) -> (f64,bool) {
	dir := strings.to_lower(strings.trim_space(kv3.text(d,0,"dir")),context.temp_allocator)
	angle: f64
	switch dir {
	case "+x","x","east": angle = 90
	case "-x","west": angle = -90
	case "-z","north": angle = 180
	case "+z","z","south": angle = 0
	case: if size.z > size.x { angle = 90 }
	}
	return angle,source.flag(d,"double_sided",dir == "")
}
