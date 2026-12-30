// RS274 subset used by the original shop programs. Keep modal coordinates
// in millimetres until the final FJOB write. Reject unsupported motion.
package actors

import "core:math"
import "core:strconv"
import "core:strings"
import le "core:encoding/endian"
import "../csg"

Tool_Move :: struct {
    target: [3]f64,
    radius,feed,rpm: f64,
    tool: u8, // FJOB spindle bits: ball, chamfer, flat, drill
    rapid: bool,
}

@(private)
tool_for :: proc(id: int) -> (u8,f64) {
    tools := [7]u8{1,2,3,0,3,3,3}
    radii := [7]f64{3,2.2,3.6,2,4,3,4.2}
    if id < 1 || id > len(tools) { return 0,0 }
    return tools[id-1],radii[id-1]
}

parse_gcode :: proc(program: string,out: []Tool_Move) -> (int,string) {
    motion,count := 0,0
    incremental := false
    pos := [3]f64{0,0,36}
    state := Tool_Move{radius=2.2,tool=2,feed=900}
    rest := program
    for line in strings.split_lines_iterator(&rest) {
        args: [3]f64
        set: [3]bool
        center: [2]f64
        retract,peck := pos.z,2.0
        drill := 0
        i := 0
        for i < len(line) {
            ch := line[i]
            i += 1
            if ch == ';' { break }
            if ch == '(' {
                for i < len(line) && line[i] != ')' { i += 1 }
                if i == len(line) { return 0,"unterminated program comment" }
                i += 1
                continue
            }
            if ch <= ' ' || ch == '%' { continue }
            if ch >= 'a' && ch <= 'z' { ch -= 32 }
            for i < len(line) && line[i] == ' ' { i += 1 }
            start := i
            if i < len(line) && (line[i] == '+' || line[i] == '-') { i += 1 }
            for i < len(line) && (line[i] == '.' || line[i] >= '0' && line[i] <= '9') { i += 1 }
            v,ok := strconv.parse_f64(line[start:i])
            if !ok || !(abs(v) <= 1e8) { return 0,"bad program word" }
            switch ch {
            case 'N':
            case 'X','Y','Z':
                args[ch-'X'],set[ch-'X'] = v,true
            case 'I','J': center[ch-'I'] = v
            case 'F': state.feed = max(60,v)
            case 'S': state.rpm = max(0,v)
            case 'R': retract = v
            case 'Q': peck = max(0.5,v)
            case 'T':
                state.tool,state.radius = tool_for(int(v))
                if state.radius == 0 { return 0,"unknown mill tool" }
            case 'M':
                switch int(v) {
                case 3,4: if state.rpm <= 1 { state.rpm = 12000 }
                case 5,30,2: state.rpm = 0
                case 6:
                case: return 0,"unsupported M code"
                }
            case 'G':
                if v != math.floor(v) { return 0,"unsupported fractional G code" }
                switch int(v) {
                case 0,1,2,3: motion = int(v)
                case 81,83: drill = int(v)
                case 90,91: incremental = v == 91
                case 17,21,80,94:
                case: return 0,"unsupported G code"
                }
            case: return 0,"unknown program word"
            }
        }
        if !set.x && !set.y && !set.z && center == {} { continue }
        target := pos
        for x,k in args { if set[k] { target[k] = x+pos[k] if incremental else x } }
        if drill != 0 {
            if retract <= target.z || count >= len(out) { return 0,"invalid drill cycle or job full" }
            state.target,state.rapid = {target.x,target.y,retract},true
            out[count] = state
            count += 1
            depth := retract
            for depth > target.z {
                if count+2 > len(out) { return 0,"job full" }
                depth = max(depth-peck,target.z) if drill == 83 else target.z
                feed := state
                feed.rapid,feed.target.z,feed.feed = false,depth,state.feed*0.7
                out[count],out[count+1] = feed,state
                count += 2
            }
            pos = state.target
            continue
        }
        state.rapid = motion == 0
        if motion < 2 {
            if count >= len(out) { return 0,"job full" }
            state.target = target
            out[count] = state
            count += 1
        } else {
            c := pos.xy+center
            radius := math.sqrt(center.x*center.x+center.y*center.y)
            if radius < 1e-4 { return 0,"arc requires I or J" }
            a := math.atan2(-center.y,-center.x)
            sweep := math.atan2(target.y-c.y,target.x-c.x)-a
            if motion == 2 && sweep >= 0 { sweep -= math.TAU }
            if motion == 3 && sweep <= 0 { sweep += math.TAU }
            if target.xy == pos.xy { sweep = -math.TAU if motion == 2 else math.TAU }
            steps := max(1,csg.arc_steps(radius,sweep))
            if count+steps > len(out) { return 0,"job full" }
            for j in 1..=steps {
                t := f64(j)/f64(steps)
                angle := a+sweep*t
                state.target = {c.x+radius*math.cos(angle),c.y+radius*math.sin(angle),pos.z+(target.z-pos.z)*t}
                if j == steps { state.target = target }
                out[count] = state
                count += 1
            }
        }
        pos = target
    }
    if count == 0 { return 0,"empty program" }
    return count,""
}

gcode_records :: proc(data: ^[dynamic]byte, moves: []Tool_Move, travel: Point) -> string {
    for m in moves {
        p := m.target
        if abs(p.x) > travel.x/2 || abs(p.y) > travel.y/2 || abs(p.z) > travel.z { return "program exceeds travel" }
        record: [10]byte
        radius := math.round(m.radius*10)
        if !(radius >= 1 && radius <= 127) { return "tool outside encoder range" }
        record[0] = (u8(radius)<<1) | u8(m.rapid)
        speed := clamp(m.feed*0.22,420,900) if m.rapid else clamp(m.feed/6,52,620)
        record[1] = u8(math.round(speed/4))
        for x,k in p {
            if abs(x) > 3200 { return "program exceeds encoder range" }
            le.put_u16(record[2+2*k:],.Big,u16(i16(math.round(x*10))))
        }
        le.put_u16(record[8:],.Big,(u16(m.tool)<<14)|u16(m.rpm/2 if m.rpm < 32766 else 16383))
        append(data,..record[:])
    }
    return ""
}
