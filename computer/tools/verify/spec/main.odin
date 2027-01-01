// Check the generated layouts against the running host.
package verify_spec

import generated "../../../target/spec"
import live "../../../shared/resource"

#assert(size_of(generated.CJ_Handle) == size_of(live.Handle))
#assert(offset_of(generated.CJ_Handle, slot) == offset_of(live.Handle, slot))
#assert(offset_of(generated.CJ_Handle, gen) == offset_of(live.Handle, generation))
#assert(size_of(generated.CJ_Rights) == size_of(live.Rights))
#assert(u16(generated.CJ_Right.Read) == u16(live.Right.Read))
#assert(u16(generated.CJ_Right.Write) == u16(live.Right.Write))
#assert(u16(generated.CJ_Right.Observe) == u16(live.Right.Observe))
#assert(u16(generated.CJ_Right.Connect) == u16(live.Right.Connect))
#assert(u16(generated.CJ_Right.Execute) == u16(live.Right.Execute))
#assert(u16(generated.CJ_Right.Delegate) == u16(live.Right.Delegate))
#assert(u16(generated.CJ_Right.Control) == u16(live.Right.Control))

#assert(u16(generated.CJ_Kind.Document) == u16(live.Kind.Bytes))
#assert(u16(generated.CJ_Kind.Events) == u16(live.Kind.Events))
#assert(u16(generated.CJ_Kind.Image) == u16(live.Kind.Image))
#assert(u16(generated.CJ_Kind.Audio) == u16(live.Kind.Audio))
#assert(u16(generated.CJ_Kind.Memory) == u16(live.Kind.Memory))
#assert(u16(generated.CJ_Kind.Control) == u16(live.Kind.Control))
#assert(u16(generated.CJ_Kind.Material) == u16(live.Kind.Material))
#assert(u16(generated.CJ_Kind.Mask) == u16(live.Kind.Mask))
#assert(u16(generated.CJ_Kind.Shader) == u16(live.Kind.Bento))
