package cart

import "core:crypto"
import "core:fmt"
import "core:strings"
import fe "../../core/abi"
import "../../core/assets"
import "../../core/shaders/bento"

PROGRAM_ALLOW_LOOPS :: u32(1)

Program_Policy :: struct {
	flags: u32,
}

Shader_Slot :: struct {
	view:         u8,
	sampler_mode: u8,
	is_depth:     u8,
	is_both:      u8,
}

Program_Info :: struct {
	stage:                   u8,
	color_outputs:           u8,
	reserved:                u16,
	grid_group_charge_bytes: u32,
	inputs:                  [2]Shader_Slot,
	error_reason:            cstring,
	error_offset:            u32,
}

when ODIN_OS == .Windows {
    foreign import sdk "system:computer_program.lib"
} else {
    foreign import sdk "system:computer_program"
}
@(private, default_calling_convention="c")
foreign sdk {
	fe_program_inspect :: proc(p: rawptr, n: u32, policy: ^Program_Policy, out: ^Program_Info) -> i32 ---
}

programs :: proc(game: string, files: []assets.Entry, request: Uses, entries: ^[dynamic]assets.Entry) -> string {
	seed: bento.Seed
	crypto.rand_bytes(transmute([]byte)seed[:])
	names: strings.Builder
	n := 0
	surface, general := false,false
	for src in files {
		path := strings.trim_prefix(src.path,"src/")
		if strings.has_suffix(path,".wgsl") { return fmt.aprintf("%s: author shaders in Bento, WGSL is generated",path) }
		if !strings.has_suffix(path,".bento") { continue }
		n += 1
		if n > fe.PROGRAM_MASK { return fmt.aprintf("%s: too many shaders (max %d)",path,fe.PROGRAM_MASK) }
		kind,code,issue := bento.cart(&seed,path,string(src.data))
		if issue != "" { return fmt.aprintf("%s: %s",path,issue) }
		if kind == "device" {
			body: strings.Builder
			text := code
			for line in strings.split_lines_iterator(&text) {
				part,_,_ := strings.partition(line,"//")
				strings.write_string(&body,part)
				strings.write_byte(&body,'\n')
			}
			code = strings.trim_space(strings.to_string(body))
		}
        if u64(len(code)) > u64(max(u32)) { return fmt.aprintf("%s: program exceeds FGS1 address space",path) }
		info: Program_Info
		policy := Program_Policy{flags = PROGRAM_ALLOW_LOOPS}
		if fe_program_inspect(raw_data(code),u32(len(code)),&policy,&info) != 0 {
			return fmt.aprintf("%s: %s at generated WGSL byte %d near %.32s",path,string(info.error_reason),info.error_offset,code[info.error_offset:])
		}
		stage := u32(info.stage)
		has_depth := info.inputs[0].is_depth != 0 || info.inputs[1].is_depth != 0
		has_view := info.inputs[0].view != 0 || info.inputs[1].view != 0
		has_filter := info.inputs[0].sampler_mode != 0 || info.inputs[1].sampler_mode != 0
		// Depth, layered view, grid, and filter bindings require matching device declarations.
		if (has_depth && !request["host.gpu.sampled_depth"]) || (has_view && !request["host.gpu.layers"]) || info.color_outputs > 1 || (has_filter && !request["host.gpu.samplers"]) ||
		   (stage == fe.PROGRAM_STORAGE && !request["host.gpu.storage"]) || (stage == fe.PROGRAM_GRID && !request["host.gpu.grid"]) {
			return fmt.aprintf("%s: program outside declared engine profile",path)
		}
		surface ||= stage == fe.PROGRAM_SURFACE
		general ||= stage != fe.PROGRAM_SURFACE
		fmt.sbprintf(&names,"%s/%s\n",game,path)
		append(entries,assets.Entry{path=fmt.aprintf("info/gpu/%d.wgsl",n),data=transmute([]byte)code})
	}
	if surface != request["host.gpu.fragment"] || general != request["host.gpu.program"] { return "program declarations disagree with shaders" }
	if n > 0 { append(entries,assets.Entry{path="info/gpu.names",data=names.buf[:]}) }
	return ""
}
