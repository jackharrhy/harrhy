package valve

import "core:math"
import "core:strings"
import "core:unicode/utf8"
import "../../core/kv3"

@(private)
emit_light :: proc(b: ^Import,props: []Property,spot: bool) {
	dst := &b.builder
	root := begin(b,"light")
	kv3.put_text(dst,"light_type","spot" if spot else "omni")
	kv3.put_point(dst,"pos",position(b,props,64))
	intensity := number(field(props,"light"),300)
	rgb,ok,brightness,has_brightness := vector(field(props,"_light"))
	if ok {
		if has_brightness { intensity = brightness }
	} else {
		color := field(props,"light_color",field(props,"_color",field(props,"color")))
		rgb,ok,_,_ = vector(color)
		if !ok { rgb = {1,0.96,0.88} }
	}
	if max(rgb.x,rgb.y,rgb.z) > 1 { rgb /= 255 }
	kv3.put(dst,"color",.Color,{vector={rounded(rgb.x),rounded(rgb.y),rounded(rgb.z),1}})
	put_number(dst,"energy",number_field(props,"light_energy","energy",clamp(intensity/150,0.2,16)))
	radius := 12 if spot else clamp(intensity/25,4,64)
	if fd := number(field(props,"_fifty_percent_distance"),0); fd > 0 {
		radius = clamp(fd/64*2.5,4,64)
	}
	put_number(dst,"range",number_field(props,"spot_range" if spot else "omni_range","range",radius))
	shadows := flag(field(props,"shadow_enabled"),flag(field(props,"shadows"),spot))
	kv3.put(dst,"shadows",.Bool,{integer=i64(shadows)})
	if spot { put_number(dst,"spot_angle",clamp(number_field(props,"spot_angle","_cone",30),1,179)) }
	att := number_field(props,"spot_attenuation" if spot else "omni_attenuation","attenuation",math.inf_f64(1))
	if !math.is_inf(att) { put_number(dst,"attenuation",max(att,0.01)) }
	if spot {
		ang, has_ang, _, _ := vector(field(props,"angles"))
		p := number(field(props,"pitch"), ang.x if has_ang else -90)
		kv3.put_point(dst,"rot",{rounded(p),yaw(heading(props)),0})
	}
	kv3.finish(dst,root)
	b.stats.lights += 1
}

@(private)
emit_notice :: proc(b: ^Import,props: []Property) {
	dst := &b.builder
	root := begin(b,"print")
	kv3.put_point(dst,"pos",position(b,props,64))
	a := number(field(props,"angle"),math.inf_f64(1))
	rot := orientation(props,{0,-90 if math.is_inf(a) else yaw(a),0})
	kv3.put_point(dst,"rot",rot)
	raw,_ := strings.replace_all(field(props,"text","INFO"),"\\n","\n")
	lines := strings.split(strings.trim_suffix(raw,"\n"),"\n")
	width := 0
	for &line in lines {
		line = strings.trim_suffix(line,"\r")
		width = max(width,utf8.rune_count(line))
	}
	k := clamp(number(field(props,"pixel_size"),0.008)/0.008,0.45,1.8)
	w := rounded(clamp(f64(width)*0.125*k+0.45,0.55,5.2))
	h := rounded(clamp(f64(len(lines))*0.42*k+0.30,0.35,2.2))
	kv3.put_point(dst,"size",{w,h,0.02})
	kv3.put_text(dst,"paper","pcb_dark")
	kv3.put_text(dst,"medium","etched_plate")
	kv3.put_text(dst,"accent","orange")
	kv3.put(dst,"double_sided",.Bool,{integer=1})
	kv3.put_text(dst,"label",strings.trim_space(lines[0]) if len(lines)>0 else "INFO")
	if len(lines)>1 {
		if body := strings.join(lines[1:],"\n"); body != "" { kv3.put_text(dst,"text",body) }
	}
	kv3.finish(dst,root)
	b.stats.entities += 1
}
