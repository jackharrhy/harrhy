-- Bounds are interior faces. Adjacent rooms share the same boundary.
function g.room(west,floor,near,east,ceiling,far)
    assert(west<east and floor<ceiling and near<far,"invalid room bounds")
    return {west=west,east=east,floor=floor,ceiling=ceiling,near=near,far=far,
            center_x=(west+east)/2,center_z=(near+far)/2}
end

function g.bays(first,last,pitch,build)
    assert(first<last and pitch>0,"invalid bay interval")
    local n=math.ceil((last-first)/pitch)
    local a=first
    for i=1,n do
        local b=i==n and last or first+(last-first)*(i/n)
        build(i-1,a,b)
        a=b
    end
end

function g.edge(r,wall,bearing,w,h,opts)
    local side=wall=="west" or wall=="east"
    assert((side or wall=="near" or wall=="far") and (bearing=="floor" or bearing=="ceiling")
           and h>0 and h<=r.ceiling-r.floor and w>0 and w<=(side and r.east-r.west or r.far-r.near),
           "invalid room edge section")
    return g.box({wall=="east" and r.east-w or r.west,
                  bearing=="ceiling" and r.ceiling-h or r.floor,
                  wall=="far" and r.far-w or r.near},
                 {wall=="west" and r.west+w or r.east,
                  bearing=="floor" and r.floor+h or r.ceiling,
                  wall=="near" and r.near+w or r.far},opts)
end
