// Integrate the oriented boundary in body-local metres. Each triangle
// closes a signed tetrahedron at the origin. Internal cut walls subtract
// material even when Box3D uses a convex proxy for collision.
package physics

import la "core:math/linalg"

Mass :: struct {
    kg: f32,
    center: Vec,
    inertia: [3]Vec,
}

DVec :: [3]f64

measure :: proc(points: []Vec, faces: [][4]u16, density: f32) -> (Mass,bool) {
    six,area: f64
    first,closure: DVec
    second: [3]DVec
    for q in faces {
        a := DVec(points[q[0]])
        b := DVec(points[q[1]])
        for k in 2..=3 {
            c := DVec(points[q[k]])
            normal := la.cross(b-a,c-a)
            closure += normal
            area += la.length(normal)
            weight := la.dot(a,normal)
            sum := a+b+c
            six += weight
            first += sum*weight
            for i in 0..<3 {
                second[i] += (sum*sum[i]+a*a[i]+b*b[i]+c*c[i])*weight
            }
            b = c
        }
    }
    if !(abs(six)>0 && la.length(closure)<=area*1e-5) { return {},false }
    center := first/(4*six)
    kg := abs(six)*f64(density)/6
    trace: f64
    for &column,i in second {
        column = (column/(20*six)-center*center[i])*kg
        trace += column[i]
    }
    result := Mass{kg=f32(kg),center=Vec(center)}
    for moment,i in second {
        column := -moment
        column[i] += trace
        result.inertia[i] = Vec(column)
    }
    x,y,z := result.inertia[0],result.inertia[1],result.inertia[2]
    valid := result.kg>0 && x.x>0 && x.x*y.y>x.y*x.y && la.dot(x,la.cross(y,z))>0
    return result,valid
}

body_mass :: proc(m: ^Member) -> f32 {
    if m.body == 0 { return 0 }
    return fb_rigid_mass(m.body)
}
