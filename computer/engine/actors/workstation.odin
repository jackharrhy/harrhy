package actors

import "../archive"
import "../props"
import "../source"
import "core:math"
import "../../sdk/odin/vector/faceplate"

// Revolve a metal barrel, a signal-coloured lip and a recessed dark well.
@(private)
jack :: proc(c: Cabinet, center: Point, signal:u32, channel:u32, scale:f64=1) {
    dst := props.batch(c.builder,c.slot|(channel<<16))
    paint := Point{f64(signal&255),f64((signal>>8)&255),f64((signal>>16)&255)}/255
    black := Point{0.012,0.014,0.017}
    colors := [5]Point{{0.20,0.21,0.22},paint,paint,{0.08,0.08,0.09},black}
    profile := [6][2]f64{{0.055,-0.085},{0.055,-0.012},{0.049,0},{0.031,0},{0.031,-0.027},{0,-0.027}}
    for i in 0..<16 {
        a,b := f64(i)*math.PI/8,f64(i+1)*math.PI/8
        l,r := Point{math.cos(a),math.sin(a),0},Point{math.cos(b),math.sin(b),0}
        for color,j in colors {
            p,q := profile[j],profile[j+1]
            z := Point{0,0,1}
            normal := (l+r)*0.5*(q.y-p.y)+z*(p.x-q.x)
            normal /= math.sqrt(normal.x*normal.x+normal.y*normal.y+normal.z*normal.z)
            points := [4]Point{l*p.x+z*p.y,r*p.x+z*p.y,r*q.x+z*q.y,l*q.x+z*q.y}
            for &v in points { v = place(c,center+v*scale) }
            props.quad(dst,points,source.rotate(normal,c.rotation),color)
        }
    }
}

@(private)
knob :: proc(c:Cabinet,p:Point,owner:u32,rim,cap:Point) {
    dst := props.batch(c.builder,owner)
    z := Point{0,0,1}
    for i in 0..<20 {
        a,b := f64(i)*math.PI/10,f64(i+1)*math.PI/10
        u,v := Point{math.cos(a),math.sin(a),0},Point{math.cos(b),math.sin(b),0}
        l,r := p+u*0.079,p+v*0.079
        top := z*0.045
        props.quad(dst,{place(c,l-top),place(c,r-top),place(c,r+top),place(c,l+top)},source.rotate((u+v)*0.5,c.rotation),rim)
        props.quad(dst,{place(c,l+top),place(c,r+top),place(c,p+top),place(c,p+top)},source.rotate(z,c.rotation),cap)
    }
}

// Deck and panel share a local coordinate system. The front edge is +Z.
@(private)
studio_bounds :: proc(a: ^Actor,c: Cabinet,w,d: f64,layout: string) {
    p := place(c,{0,1.65,0.15})
    e := Point{abs(a.axis.z)*w/2+abs(a.axis.x)*d/2,1.25,abs(a.axis.x)*w/2+abs(a.axis.z)*d/2}
    if layout == "keyboard" { e.y = 0.26; p.y -= 0.41 }
    a.lo,a.hi,a.low,a.high = p-e,p+e,w,d
    a.terminal = place(c,{0.42,faceplate.JACK_Y,0.24})
}

@(private)
workstation :: proc(frame: Cabinet, layout: string,wall:bool,labels:string,reader:bool) -> (f64,f64,Point) {
    c := frame
    c.mobile = true
    // One instanced segment prototype per patch source.
    props.block(c.builder,c.slot|(archive.LEAD<<16),{},{1,1,1},{1,1,1},{})
    owner := c.slot|(archive.CASEWORK<<16)
    coal := Point{0.10,0.11,0.12}
    ink := Point{0.027,0.032,0.036}
    cream := Point{0.84,0.81,0.71}
    wood := Point{0.36,0.19,0.095}
    steel := Point{0.47,0.5,0.52}
    brass := Point{0.97,0.53,0.055}
    rear := c
    rear.rotation.y += 180
    if layout == "keyboard" {
        for x in ([2]f64{-0.91,0.91}) {
            part(c,{x,0.60,0.20},{0.08,1.08,0.11},coal)
            part(c,{x,0.13,0.20},{0.15,0.08,0.85},ink)
            for z in ([2]f64{-0.135,0.535}) {
                part(c,{x,0.057,z},{0.079,0.114,0.115},coal)
                part(c,{x,0.058,z},{0.096,0.058,0.058},steel)
            }
            part(c,{x,1.14,0.62},{0.172,0.11,0.072},ink)
            part(c,{x,1.14,0.667},{0.137,0.041,0.049},brass)
        }
        part(c,{0,1.239,0.236},{2.06,0.198,0.646},coal)
        for side in ([2]f64{-1,1}) {
            part(c,{side*0.918,1.325,0.215},{0.176,0.24,0.707},wood)

        }
        for i in 0..<archive.KEY_COUNT {
            x := (f64(i)-f64(archive.KEY_COUNT-1)*0.5)*archive.KEY_WIDTH
            part(c,{x,1.363,0.361},{archive.KEY_WIDTH-0.004,0.05,0.433},cream,8+u32(i))
            if i%7 != 2 && i%7 != 6 {
                part(c,{x+archive.KEY_WIDTH*0.5,1.43,0.272},{0.045,0.084,0.255},ink,40+u32(i))
            }
        }

        part(c,{0,1.095,0.19},{2.12,0.10,0.78},wood,wood=true)
        jack(rear,{-0.42,1.095,0.24},faceplate.MIDI,archive.PATCH_OUT)
        props.label(c.builder,owner,place(rear,{-0.2,1.095,0.208}),rear.rotation,{0.26,0.067},"MIDI OUT")
        return 2.12,1.04,{}
    }
    if layout == "monitor" {
        part(frame,{0,1.29,-0.24},{1.22,2.58,0.8},ink,solid=true)
        part(frame,{0,1.30,0.18},{1.12,2.42,0.045},coal)
        for side in ([2]f64{-1,1}) {
            part(frame,{side*0.61,1.3,-0.24},{0.045,2.6,0.85},wood,wood=true)
        }
        for y in ([2]f64{0.69,1.71}) {
            for k in -14..=14 {
                v := f64(k)*0.031
                width := 2*math.sqrt(0.46*0.46-v*v)
                part(frame,{0,y+v,0.221},{width,0.03,0.036},steel)
                part(frame,{0,y+v,0.246},{width*0.90,0.029,0.022},coal)
                if abs(k)<6 {
                    part(frame,{0,y+v,0.263},{2*math.sqrt(0.030-v*v),0.03,0.016},ink)
                }
            }
        }
        part(frame,{0,2.26,0.22},{0.55,0.13,0.035},ink)
        jack(rear,{0.42,1.20,0.765},faceplate.AUDIO,archive.PATCH_IN,1.48)
        props.label(c.builder,owner,place(rear,{0.148,1.20,0.651}),rear.rotation,{0.29,0.079},"XLR IN",cream)
        return 1.28,1.92,{}
    }
    // Each bay supports its own rails. Only the insert follows an ejection.
    if !wall {
    part(frame,{0,1.21,0.04},{1.4,0.095,1.25},wood,solid=true,wood=true)
    for x in ([2]f64{-0.61,0.61}) {
        part(frame,{x,0.775,0.02},{0.125,0.91,0.81},coal)
        part(frame,{x,0.36,0.02},{0.142,0.08,0.92},ink)
    }
    part(frame,{0,1.10,0.046},{1.35,0.13,1.08},coal)
    part(frame,{0,1.10,0.594},{1.29,0.089,0.024},steel)
    part(frame,{0,0.79,-0.39},{1.4,0.31,0.075},coal)
    }
    // The bench remains fixed. Both the rack shell and cartridge have grips.
    rail := c
    rail_owner := c.slot|(archive.BAY<<16)
    part(rail,{0,1.815,-0.18},{1.32,1.09,0.31},coal,archive.BAY)
    for side in ([2]f64{-1,1}) {
        part(rail,{0.671*side,2.10,-0.05},{0.052,1.68,0.63},coal,archive.BAY)
        part(rail,{0.671*side,2.10,0.272},{0.039,1.68,0.02},steel,archive.BAY)
    }
    fasteners(rail,rail_owner,{0,2.10,0.283},{1.342,1.54},0.015)
    part(rail,{0,2.947,-0.05},{1.4,0.043,0.63},coal,archive.BAY)
    part(rail,{0,2.68,-0.18},{1.30,0.55,0.25},ink,archive.BAY)

    for side in ([2]f64{-1,1}) {
        part(rail,{side*0.64,2.04,0.309},{0.055,0.40,0.125},steel,archive.BAY)
        part(rail,{side*0.64,2.04,0.375},{0.054,0.27,0.025},ink,archive.BAY)
        part(c,{side*0.22,1.59,0.25},{0.05,0.055,0.16},steel)
    }
    part(rail,{0,1.18,-0.05},{1.29,0.055,0.63},coal,archive.BAY)
    props.label(c.builder,rail_owner,place(c,{0,1.91,-0.018}),c.rotation,{0.62,0.092},"OPEN BAY")
    part(c,{0,1.59,0.234},{0.29,0.045,0.04},brass)
    props.label(c.builder,owner,place(c,{0,1.59,0.257}),c.rotation,{0.213,0.048},"PULL",ink)
    part(c,{0,1.964,-0.06},{1.26,0.83,0.32},coal)
    part(c,{0,faceplate.JACK_Y,0.03},{1.31,0.19,0.22},ink)
    rear.origin = place(c,{0,-0.8,-0.235})
        behind := (wall && layout != "sequencer" && layout != "midi_cv") || (!wall && (layout == "sum" || layout == "sequencer"))
    bus := rear if behind else c
    if behind {
        part(c,{0,2.77,0.072},{1.30,0.32,0.16},coal)
        props.label(c.builder,owner,place(c,{0,2.77,0.16}),c.rotation,{1.05,0.101},labels if len(labels)>0 else "REAR BUS")
    }
    part(rear,{0,faceplate.JACK_Y,0.058},{1.3,0.215,0.124},ink)
    part(bus,{0,faceplate.MULT_Y,0.03},{1.31,0.31,0.22},steel)
    part(bus,{0,faceplate.MULT_Y,0.148},{1.26,0.18,0.014},ink)
    output := faceplate.CV if layout == "midi_cv" else faceplate.AUDIO
    for tap in 0..=faceplate.TAPS {
        if layout == "sequencer" && tap == 0 { continue }
        x := faceplate.socket_x(tap)
        jack(bus,{x,faceplate.MULT_Y,0.24},layout == "sequencer" ? faceplate.MIDI : output,archive.CASEWORK)
    }
    if len(labels)>0 {
        props.label(c.builder,owner,place(bus,{0,2.88,0.16}),bus.rotation,{1.19,0.076},labels)
    } else {
    props.label(c.builder,owner,place(bus,{-0.415,2.88,0.16}),bus.rotation,{0.20,0.06},"IN")
    props.label(c.builder,owner,place(bus,{0.13,2.88,0.164}),bus.rotation,{0.70,0.065},"MULT   1 : 4")
    }
    if reader {
        part(c,{0,2.49,0.13},{1.28,0.22,0.20},steel)
        for label,i in ([3]string{"SONG","INST","SHOW"}) {
            x:=f64(i-1)*0.415
            part(c,{x,2.46,0.231},{0.368,0.087,0.016},coal)
            part(c,{x,2.46,0.241},{0.324,0.057,0.008},ink)
            props.label(c.builder,owner,place(c,{x,2.548,0.233}),c.rotation,{0.21,0.055},label,cream)
        }
    }
    if layout == "sum" {
        for i in 0..<4 {
            x := faceplate.mix_x(i)
            jack(bus,{x,faceplate.JACK_Y,0.24},faceplate.AUDIO,archive.PATCH_IN)
            props.label(c.builder,owner,place(bus,{x-0.087,faceplate.JACK_Y,0.15}),bus.rotation,{0.055,0.081},faceplate.controls[faceplate.MIX_START+i].label)
        }
    } else if layout != "sequencer" {
        input := rear if (wall && layout == "fx") || (!wall && (layout == "synth" || layout == "module" || layout == "sampler" || layout == "midi_cv" || layout == "cv_voice")) else c
        signal := faceplate.CV if layout == "cv_voice" else faceplate.AUDIO if layout == "fx" else faceplate.MIDI
        jack(input,{0.42,faceplate.JACK_Y,0.24},signal,archive.PATCH_IN)
        label := "CV GATE" if layout == "cv_voice" else "LINE IN" if layout == "fx" || layout == "monitor" else "MIDI IN"
        props.label(c.builder,owner,place(input,{0.205,faceplate.JACK_Y,0.146}),input.rotation,{0.25,0.074},label)
    }
    if layout != "monitor" {
        line := rear if layout == "sequencer" else bus
        jack(line,{-0.42,faceplate.JACK_Y,0.24},output,archive.PATCH_OUT)
        if layout != "sum" { props.label(c.builder,owner,place(line,{-0.20,faceplate.JACK_Y,0.146}),line.rotation,{0.25,0.074},layout == "midi_cv" ? "CV GATE" : "LINE OUT") }
    }
    plate, _ := faceplate.plate(1.28)
    face := Point{0,1.37,0.1195}
    part(c,face-props.Z*(faceplate.DEPTH/2),{plate.width,faceplate.HEIGHT,faceplate.DEPTH},steel)
    if layout == "sequencer" || layout == "sampler" || layout == "midi_cv" {
        for i in 0..<plate.bays*faceplate.ROWS {
            slot := faceplate.insert(plate,i)
            part(c,face+slot.pos,slot.size,ink)
        }
    } else {

        for ctrl,i in faceplate.controls {
            if (i >= faceplate.MIX_START) != (layout == "sum") { continue }
            dial := ctrl.travel == 0
            if dial != (layout == "synth" || layout == "sum") { continue }
            p := Point{ctrl.x,ctrl.y,ctrl.z}
            channel := u32(i+1)
            if dial {
                knob(c,p,owner,steel,ink)
                part(c,p+Point{0,0,0.049},{0.023,0.023,0.012},brass,channel)
                props.label(c.builder,owner,place(c,p+Point{0,0.103,-0.047}),c.rotation,{0.18,0.062},ctrl.label,cream)
            } else {
                part(c,p-Point{0,0,0.038},{0.014,ctrl.travel+0.022,0.039},ink)
                for tick in -4..=4 {
                    part(c,p+Point{-0.054,f64(tick)*ctrl.travel/8,-0.047},{0.036,0.006,0.01},ink)
                }
                part(c,p,{0.12,0.048,0.056},coal,channel)
                part(c,p+Point{0,0,0.029},{0.10,0.009,0.005},cream,channel)
                props.label(c.builder,owner,place(c,p+Point{0,0.18,-0.045}),c.rotation,{0.17,0.044},ctrl.label)
            }
        }
    }
    return 1.4,1.32,{0,1.941,0.185}
}
