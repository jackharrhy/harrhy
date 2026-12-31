package steps_dsp

import binding "../../../sdk/odin/controls"

// A one-field FGS1 checkpoint. Copy the cells once at publication. Cues
// remain live controls and never rebuild the schedule.
prepare :: proc(state:rawptr,data:[]byte)->bool {
    v:=cast(^State)state
    header :: 56+16
    if len(data)!=header+binding.BANKS*64+1 || string(data[:4])!="FGS1" {return false}
    for &bank,i in v.banks {
        for &row,j in bank {
            for k in 0..<16 {
                cell:=data[header+i*64+j*16+k]
                if cell>3 {return false}
                row|=u32(cell)<<uint(k*2)
            }
        }
    }
    return true
}
release :: proc(state:rawptr) {}
