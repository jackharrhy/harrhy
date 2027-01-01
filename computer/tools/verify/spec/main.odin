// Only verification can see both the proposal and the shipping namespace.
package verify_spec

import draft "../../../target/spec"
import live "../../../shared/resource"

#assert(size_of(draft.CJ_Handle) == size_of(live.Handle))
#assert(offset_of(draft.CJ_Handle, slot) == offset_of(live.Handle, slot))
#assert(offset_of(draft.CJ_Handle, gen) == offset_of(live.Handle, generation))
#assert(size_of(draft.CJ_Rights) == size_of(live.Rights))
#assert(u16(draft.CJ_Rights_Read) == 1 << u16(live.Right.Read))
#assert(u16(draft.CJ_Rights_Write) == 1 << u16(live.Right.Write))
#assert(u16(draft.CJ_Rights_Observe) == 1 << u16(live.Right.Observe))
#assert(u16(draft.CJ_Rights_Connect) == 1 << u16(live.Right.Connect))
#assert(u16(draft.CJ_Rights_Execute) == 1 << u16(live.Right.Execute))
#assert(u16(draft.CJ_Rights_Delegate) == 1 << u16(live.Right.Delegate))
#assert(u16(draft.CJ_Rights_Control) == 1 << u16(live.Right.Control))
