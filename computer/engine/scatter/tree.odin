package scatter

import "core:math"
import la "core:math/linalg"

// Each bough has a ridge and an irregular, drooping tip. Varying
// azimuth between whorls keeps the gaps open in profile.
fir :: proc(out: ^[dynamic]Face, seed: i64, whorls := 10, branches := 7) {
    rng := stream(seed)
    height := uniform(&rng,5.2,7.4)
    skirt := uniform(&rng,0.12,0.23)
    radius := uniform(&rng,1.48,1.94)
    taper(out,.Bark,{-0.45,height,0.125,0.009},7,{false,true})
    buttress(out,seed)
    // Crossed sprays share a centre stem. Older branches sag and spread
    // while young growth at the leader points upwards.
    for j in 0..<whorls {
        t := f64(j)/f64(whorls)
        y := height*(skirt+(1-skirt)*t)
        phase := f64(j)*2.39996+uniform(&rng,-0.28,0.28)
        for k in 0..<branches {
            angle := phase+(f64(k)+uniform(&rng,-0.17,0.17))*2*math.PI/f64(branches)
            axis := Point{math.cos(angle),0,math.sin(angle)}
            side := Point{-axis.z,0,axis.x}
            r := radius*(1-t*t*0.45-0.48*t)*uniform(&rng,0.73,1.17)
            root := Point{0,y+uniform(&rng,-0.15,0.15),0}
            tip := root+axis*r+Point{0,r*(0.6*t-uniform(&rng,0.28,0.64))+0.28*t,0}
            for sign in ([2]f64{-1,1}) {
                fan := (side*sign+Point{0,uniform(&rng,0.47,1.12),0})*(0.34*r+0.1)
                emit(out,.Needles,[]Point{root-fan,root+fan,tip})
            }
        }
    }
    for k in 0..<3 {
        a := f64(k)*math.PI/3
        side := Point{math.cos(a),0,math.sin(a)}*0.32
        root := Point{0,height-0.86,0}
        emit(out,.Needles,[]Point{root-side,root+side,Point{0,height+0.16,0}})
    }
}

// The main fork carries the upper crown. Lower limbs spread farther.
birch :: proc(out: ^[dynamic]Face, seed: i64) {
    rng := stream(seed)
    h := uniform(&rng,4.1,5.9)
    taper(out,.Bark,{-0.25,h,0.14,0.045},7,{false,true})
    for j in 0..<6 {
        t := f64(j)/6
        a := f64(j)*2.4+uniform(&rng,-0.4,0.4)
        axis := Point{math.cos(a),0,math.sin(a)}
        root := Point{0,h*(0.26+0.5*t),0}
        end := axis*(1.5-t)*uniform(&rng,0.75,1.18)+Point{0,h*(0.63+0.43*t),0}
        v := la.normalize(end-root)
        u := Point{-axis.z,0,axis.x}
        w := la.cross(v,u)
        ring: [5]Point
        for &p,i in ring {
            angle := 2*math.PI*f64(i)/5
            p = u*math.cos(angle)+w*math.sin(angle)
        }
        for p,i in ring {
            q := ring[(i+1)%5]
            bark_strip(out,root+p*0.085,root+q*0.085,end+p*0.028,end+q*0.028,i,5,la.length(end-root)/(2*math.PI*0.085))
        }
        size := uniform(&rng,0.84,1.21)
        lobe(out,end,Point{1.17,1.42,1.12}*size,seed+i64(j),i64(j)*7)
    }
}
