package fields

import ir "../../shared/field_ir"
import "../../sdk/odin/pins"

// One RGBA fetch per frequency range. The product of scale and period
// must fit a 1024-wide page and wrap at an integer lattice corner.
periods :: [2]f32{32,4}
period_values := periods
Band :: struct {
    hz: [4]f32,
    mix: [4][4]f32,
}
Plan :: [len(periods)]Band

Kind :: enum { Dynamic, Number, Coordinates, Frequency, Linear }
Term :: struct {
    kind: Kind,
    value: f32,
    page: int,
    weight: [4]f32,
}

admit :: proc(plan:^Plan, hz:f32) -> Term {
    if hz<=0 || hz>256 { return {} }
    for period,b in periods {
        cells:=hz*period
        if cells<2 || cells>1024 || f32(int(cells/2)*2)!=cells { continue }
        for old,c in plan[b].hz {
            if old!=0 && old!=hz { continue }
            plan[b].hz[c]=hz
            t:=Term{kind=.Linear,page=b}
            t.weight[c]=1
            return t
        }
    }
    return {}
}

// The default for every operation is dynamic. In particular a mask,
// footprint, world position, geometry input or unconnected control
// prevents folding through its consumer, even when its current value is zero.
analyze :: proc(rows:Graph,nodes:[]int,plan:^Plan,collect:bool) -> []Term {
    terms:=make([]Term,len(rows))
    for i in nodes {
        row:=rows[i]
        a,b:=terms[row[1]],terms[row[2]]
        op:=pins.Op(row[0])
        #partial switch op {
        case .Number: terms[i]={kind=.Number,value=transmute(f32)row[4]}
        case .UV: terms[i]={kind=.Coordinates,value=1}
        case .Scale:
            if a.kind==.Coordinates && b.kind==.Number {
                terms[i]={kind=.Coordinates,value=a.value*b.value}
            }
        case .Grain:
            if a.kind!=.Coordinates || !(a.value>0 && a.value<=256) { continue }
            if collect { terms[i]=admit(plan,a.value); continue }
            terms[i]={kind=.Frequency,value=a.value}
            for page,j in plan^ {
                for hz,c in page.hz {
                    if hz==a.value {
                        terms[i]={kind=.Linear,page=j}
                        terms[i].weight[c]=1
                    }
                }
            }
        case .Add,.Subtract,.Multiply:
            if (a.kind!=.Number && a.kind!=.Linear) || (b.kind!=.Number && b.kind!=.Linear) { continue }
            if a.kind==.Linear && b.kind==.Linear && (a.page!=b.page || op==.Multiply) { continue }
            t:=a if a.kind==.Linear else b
            #partial switch op {
            case .Add: t.value=a.value+b.value; t.weight=a.weight+b.weight
            case .Subtract: t.value=a.value-b.value; t.weight=a.weight-b.weight
            case .Multiply: t.value=a.value*b.value; t.weight=a.weight*b.value+b.weight*a.value
            case: unreachable()
            }
            if abs(t.value)<=max(f32) && abs(t.weight.x)<=max(f32) && abs(t.weight.y)<=max(f32) &&
               abs(t.weight.z)<=max(f32) && abs(t.weight.w)<=max(f32) { terms[i]=t }
        }
    }
    return terms
}

// A sum can replace one octave only when every path from that octave
// to a channel root crosses the sum. Walk the DAG backwards, stopping at
// the candidate. Shared leaves used for relief or wear must stay available.
stock_plan :: proc() -> Plan {
    rows:=stock_rows
    roots:=stock_roots
    all:=make([]int,len(roots)*4)
    for &r,i in roots { copy(all[i*4:][:4],r[:]) }
    nodes,ok:=ir.order(rows[:],all)
    assert(ok)
    plan:Plan
    terms:=analyze(rows[:],nodes,&plan,true)
    for &band,b in plan {
        for _,c in band.hz { band.mix[c][c]=1 }
        best,span:=0,0
        for i in nodes {
            t:=terms[i]
            if t.kind!=.Linear || t.page!=b { continue }
            size:=0
            for w in t.weight {
                if w<0 { size=0;break }
                if w>0 { size+=1 }
            }
            if size>span && size>=3 { best,span=i,size }
        }
        if best==0 { continue }
        needed:=make([]bool,len(rows))
        for i in all { needed[i]=true }
        keep:[4]bool
        #reverse for i in nodes {
            if !needed[i] || i==best { continue }
            if rows[i][0]==u32(pins.Op.Grain) && terms[i].kind==.Linear && terms[i].page==b {
                for w,j in terms[i].weight { if w!=0 { keep[j]=true } }
            }
            for child in rows[i][1:4] { needed[child]=true }
        }
        for w,c in terms[best].weight {
            if w>0 && !keep[c] { band.mix[c]=terms[best].weight; break }
        }
    }
    return plan
}
