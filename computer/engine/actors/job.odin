// Lower authored machining paths to the board's FJOB cartridge format.
// Coordinates are tenths of a millimetre, with Z zero at stock surface.
package actors

import "core:encoding/endian"
import "core:math"
import "core:fmt"
import "../../core/kv3"
import "../source"
import "../archive"
import "../csg"

@(private)
waypoint :: proc(data: ^[dynamic]byte, p: [2]f64, z: f64, rapid: bool, profile: u8 = 0) {
	record: [10]byte
	record[0],record[1] = (0x40 + profile) | u8(rapid), 32 if rapid else 10
	for value,i in ([3]f64{p.x,p.y,z}) {
		endian.put_u16(record[2+2*i:],.Big,u16(i16(math.round(value*10))))
	}
	if !rapid { endian.put_u16(record[8:],.Big,6000) }
	append(data,..record[:])
}

// A sweep starts and ends clear of the billet on any face. X and Y are
// centred on the bed. Z is the signed height of the ball centre.
@(private)
side_pass :: proc(d: kv3.Document, i: int, stock,travel: Point, radius: f64) -> (Point,Point,bool) {
	a,ok := vector(d,"from_mm",i)
	b,valid := vector(d,"to_mm",i)
	if !ok || !valid || a == b { return {},{},false }
	for k in 0..<3 {
		a[k],b[k] = math.round(a[k]*10)/10,math.round(b[k]*10)/10
	}
	if a == b { return {},{},false }
	for v in ([2]Point{a,b}) {
		if !(abs(v.x) <= travel.x/2 && abs(v.y) <= travel.y/2 &&
		     abs(v.z) <= travel.z) { return {},{},false }
		if abs(v.x) < stock.x/2+radius && abs(v.y) < stock.z/2+radius &&
		   v.z < radius && v.z > -stock.y-radius { return {},{},false }
	}
	return a,b,true
}

mounted_job :: proc(d: kv3.Document, travel: Point) -> ([]byte,string) {
	part := kv3.get(d,0,"mounted_part")
	if part < 0 { return nil,"missing job cartridge" }
	stock,ok := vector(d,"stock_mm",part)
	if !ok { return nil,"missing stock" }
	cusp := source.number(d,"cusp_mm",0)
	if kv3.get(d,0,"cusp_mm") >= 0 && !(cusp > 0) { return nil,"invalid cusp height" }
	allowance := source.number(d,"arc_allowance_mm",0)
	if kv3.get(d,0,"arc_allowance_mm") >= 0 && !(allowance > 0) { return nil,"invalid arc allowance" }
	
	data := make([dynamic]byte,28)
	copy(data[:4],"FJOB")
	flags := u16(archive.JOB_ETCH) if source.flag(d,"laser_etch",false) else u16(0)
	copy(data[12:28],kv3.text(d,part,"model"))
	axis := [3]string{"X","Y","Z"}
	for n,i in ([3]f64{stock.x,stock.z,stock.y}) {
		if !(n >= 0.1 && n <= 3200) { return nil,"stock outside encoder range" }
		if n > travel[i] { return nil,fmt.aprintf("blank %g mm exceeds %s travel %g mm",n,axis[i],travel[i]) }
		endian.put_u16(data[4+2*i:],.Big,u16(math.round(n*10)))
	}
	tool := source.number(d,"endmill_r_mm",0,part)
	minimum := max(0.1,source.number(d,"min_tool_r_mm",0))
	if tool < minimum { return nil,fmt.aprintf("tool radius %g mm below machine minimum %g mm",tool,minimum) }
	if !(tool >= minimum && tool <= min(stock.x,stock.z)/2) {
		return nil,"invalid end mill for mounted stock"
	}
	if program := kv3.text(d,part,"gcode"); program != "" {
        moves := make([]Tool_Move,archive.JOB_MOVES)
        defer delete(moves)
        count,err := parse_gcode(program,moves)
        if err != "" { return nil,err }
        // A cartridge sourced from a CAM file declares the table as Z zero.
        // Internal sweeps always take their Z from the stock's upper surface.
        if kv3.text(d,part,"datum") == "bed" {
            for &m in moves[:count] { m.target.z -= stock.y }
        }
        program_moves := moves[:count]
        for move in program_moves {
            if !move.rapid && move.radius < minimum {
                return nil,fmt.aprintf("CAM tool radius %g mm below machine minimum %g mm",move.radius,minimum)
            }
        }
        finished: []Tool_Move
        defer delete(finished)
        square := source.flag(d,"square_steps",false)
        if cusp > 0 || allowance > 0 || square {
            finished = make([]Tool_Move,archive.JOB_MOVES)
            count,err = finish_program(program_moves,finished,cusp,allowance,square)
            if err != "" { return nil,err }
            program_moves = finished[:count]
        }
        if fault := gcode_records(&data,program_moves,travel); fault != "" { return nil,fault }
        endian.put_u16(data[10:],.Big,flags|archive.JOB_TOOL_TENTHS|u16(count))
        return data[:],""
    }
    features := kv3.get(d,part,"features")
	if features < 0 || d[features].kind != .Array { return nil,"missing job features" }
	for i := features+1; i < d[features].next; i = d[i].next {
		if kv3.text(d,i,"op") == "sweep" {
			a,b,valid := side_pass(d,i,stock,travel,tool)
			if !valid { return nil,"invalid side-entry sweep" }
			if len(data)+40 > archive.ROM_BYTES { return nil,"job exceeds socket ROM" }
			waypoint(&data,a.xy,5,true)
			waypoint(&data,a.xy,a.z,true)
			waypoint(&data,b.xy,b.z,false,0x30)
			waypoint(&data,b.xy,5,true)
			continue
		}
		pos := kv3.get(d,i,"pos_mm")
		depth := source.number(d,"depth_mm",0,i)
		if pos < 0 || d[pos].kind != .Vec2 || !(depth > 0 && depth <= stock.y) { return nil,"invalid feature" }
		center := d[pos].value.vector.xy
		// Bounded by the cartridge's available waypoint records, including
		// approach and retract. Reject oversized features before expanding them.
		remaining := (archive.ROM_BYTES-len(data))/10-2
		path := make([dynamic][2]f64)
		defer delete(path)
		stepover := 1.5*tool
		if kv3.text(d,i,"tool") == "ball" {
			stepover = f64(pitch_counts(tool,cusp if cusp > 0 else 0.025,0))/10
			if stepover <= 0 { return nil,"cusp below encoder resolution or outside tool range" }
		}
		switch kv3.text(d,i,"op") {
		case "pocket","slot","contour":
			size := kv3.get(d,i,"size_mm")
			if size < 0 || d[size].kind != .Vec2 { return nil,"missing feature size" }
			half := d[size].value.vector.xy*0.5
			if !(half.x >= tool && half.y >= tool && half.x <= stock.x/2 && half.y <= stock.z/2) {
				return nil,"pocket outside tool range"
			}
			extent := half-tool
			if kv3.text(d,i,"op") == "contour" {
                if remaining < 5 || min(extent.x,extent.y) <= tool { return nil,"invalid contour" }
                for corner in ([5][2]f64{{-1,-1},{1,-1},{1,1},{-1,1},{-1,-1}}) {
                    append(&path,center+corner*extent)
                }
                break
            }
            // Offset by one tool radius, then clear with overlapping passes.
			steps := max(1,int(math.ceil(extent.y*2/stepover)))
			if 2*(steps+1)+4 > remaining { return nil,"job exceeds socket ROM" }
			for j in 0..=steps {
				y := extent.y*(2*f64(j)/f64(steps)-1)
				x := extent.x if j%2 == 1 else -extent.x
				append(&path,center+[2]f64{x,y},center+[2]f64{-x,y})
			}
			// A raster alone leaves a scalloped wall at each turnaround.
			// Trace the perimeter from the last corner at full depth.
			x := extent.x if steps%2 == 0 else -extent.x
			for v in ([4][2]f64{{-x,extent.y},{-x,-extent.y},{x,-extent.y},{x,extent.y}}) {
				append(&path,center+v)
			}
		case "bore","drill":
			r := source.number(d,"r_mm",tool,i)
			if !(r >= tool && r <= min(stock.x,stock.z)/2) { return nil,"invalid bore radius" }
			append(&path,center)
			rings := int(math.ceil((r-tool)/stepover))
			segments := csg.arc_steps(r-tool,math.TAU)
			if 1+(1+segments)*rings > remaining { return nil,"job exceeds socket ROM" }
			for j in 1..=rings {
				radius := (r-tool)*f64(j)/f64(rings)
				for k in 0..=segments {
					angle := math.TAU*f64(k)/f64(segments)
					append(&path,center+[2]f64{math.cos(angle),math.sin(angle)}*radius)
				}
			}
		case: return nil,"unsupported job feature"
		}
        profile: u8
        switch kv3.text(d,i,"tool") {
        case "","flat":
        case "ball": profile = 0x10
        case "drill": profile = 0x20
        case "chamfer": profile = 0x40
        case: return nil,"unknown cutter profile"
        }
        // Open slots may break out of the blank. Keep the centre inside
        // the material and the entire cutter inside the machine travel.
        boundary := stock.xz
        if kv3.text(d,i,"op") == "slot" {
            if abs(center.x) >= stock.x/2 || abs(center.y) >= stock.z/2 {
                return nil,fmt.aprintf("%s: slot centre outside stock",kv3.text(d,i,"label"))
            }
            boundary = travel.xy
        }
        waypoint(&data,path[0],5,true)
		for p in path {
			if !(abs(p.x)+tool <= boundary.x/2 && abs(p.y)+tool <= boundary.y/2) {
                return nil,fmt.aprintf("%s: cutter outside %g x %g mm boundary",kv3.text(d,i,"label"),boundary.x,boundary.y)
            }
			waypoint(&data,p,-depth,false,profile)
		}
		waypoint(&data,path[len(path)-1],5,true)
	}
	if len(data) == 28 { return nil,"empty job" }
	endian.put_u16(data[10:],.Big,flags|u16((len(data)-28)/10))
	return data[:],""
}
