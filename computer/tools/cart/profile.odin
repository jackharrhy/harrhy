// Requests for an engine-generated paint cartridge. The manifest decides
// which devices the game needs. The provider decides what it can back.
package cart

import "core:fmt"
import "core:strings"
import fe "../../core/abi"
import "../../core/kv3"
import "../../engine/author"
import "../../engine/cartridge"

Uses :: map[string]bool

uses :: proc(doc: kv3.Document) -> Uses {
	result: Uses
	for s in cartridge.list(doc,"uses") { result[s] = true }
	return result
}

@(private)
feature :: proc(command: u32) -> u32 { return 1 << (command-1) }

declaration :: proc(request: Uses, profile: author.Profile) -> (string,string) {
	features: u32 = fe.FEATURE_RX_RING
	devices: u32
	gpu: u32
	for key in request {
		switch key {
		case "kv3","guest.arena","guest.box3d","host.files","guest.math","host.mesh","guest.cj":
        case "vector": features |= fe.FEATURE_VECTOR_SLAB
        case "ripple","host.paint": features |= feature(fe.CMD_TEX_UPLOAD_RGBA8)
		case "host.input": devices |= fe.DEVICE_INPUT
		case "host.display": devices |= fe.DEVICE_DISPLAY
		case "host.audio":
			features |= feature(fe.CMD_AUDIO_PCM_PUSH)
			devices |= fe.DEVICE_AUDIO
		case "host.surface": features |= fe.FEATURE_SURFACES
		case "host.mesh.sampler": gpu |= fe.COPROC_MESH_SAMPLER
		case "host.mesh.blend": gpu |= fe.COPROC_BLEND
		case "host.gpu.work": gpu |= fe.COPROC_GPU_WORK
		case "host.gpu.raster": gpu |= fe.COPROC_RASTER
		case "host.gpu.depth": gpu |= fe.COPROC_DEPTH
		case "host.gpu.pass": gpu |= fe.COPROC_PASS
		case "host.gpu.program": gpu |= fe.COPROC_PROGRAM | fe.COPROC_TARGET | fe.COPROC_CLIP_TRIS
		case "host.gpu.fragment": gpu |= fe.COPROC_FRAGMENT
		case "host.gpu.draw": gpu |= fe.COPROC_DRAW
		case "host.gpu.storage": gpu |= fe.COPROC_STORAGE
		case "host.gpu.arguments": gpu |= fe.COPROC_ARGUMENTS | fe.COPROC_STORAGE
        case "host.gpu.samplers": gpu |= fe.COPROC_SAMPLERS
        case "host.gpu.mesh_target": gpu |= fe.COPROC_MESH_TARGET
        case "host.gpu.sampled_depth": gpu |= fe.COPROC_SAMPLED_DEPTH
        case "host.gpu.formats": gpu |= fe.COPROC_FORMATS
        case "host.gpu.copy": gpu |= fe.COPROC_COPY | fe.COPROC_TARGET
        case "host.gpu.view": gpu |= fe.COPROC_VIEW
        case "host.gpu.state": gpu |= fe.COPROC_STATE | fe.COPROC_VIEW | fe.COPROC_FORMATS
        case "host.gpu.levels": gpu |= fe.COPROC_LEVELS | fe.COPROC_FORMATS | fe.COPROC_TARGET
        case "host.gpu.layers": gpu |= fe.COPROC_LAYERS | fe.COPROC_LEVELS | fe.COPROC_FORMATS | fe.COPROC_TARGET
        case "host.gpu.grid": gpu |= fe.COPROC_GRID | fe.COPROC_STORAGE
        case "host.gpu.indirect": gpu |= fe.COPROC_INDIRECT | fe.COPROC_ARGUMENTS | fe.COPROC_STORAGE
        case "host.gpu.pull": gpu |= fe.COPROC_PULL | fe.COPROC_DRAW
        case "host.gpu.mipmaps": gpu |= fe.COPROC_MIPMAPS
		case: return "",fmt.aprintf("unknown engine dependency %s",key)
		}
	}
	if gpu != 0 {
		devices |= fe.DEVICE_DISPLAY | fe.DEVICE_GPU
		features |= feature(fe.CMD_TEX_UPLOAD_RGBA8) | feature(fe.CMD_MESH_UPLOAD) | feature(fe.CMD_DRAW_INSTANCES) |
		            feature(fe.CMD_DRAW_DYNAMIC_TRIS) | feature(fe.CMD_SET_CAMERA) | feature(fe.CMD_SET_UI_PROP)
	}
	words := [36]u32{
		0x314d4246,1,
		64,fe.PREFER_HOST_KIB, 512,u32(profile.room.tx/1024),
		profile.init_fuel.minimum,profile.init_fuel.preferred,
		profile.tick_fuel.minimum,profile.tick_fuel.preferred, 8,max(u32),
		0,u32(profile.room.instances), 16,u32(profile.package_limits.commands),
		0,0, 4096,fe.PREFER_HOST_KIB, 0,u32(profile.room.file/1024), 0,fe.PREFER_HOST_KIB,
		features,fe.FEATURE_KNOWN,devices,0,0,gpu,3,10,0,0,0,0,
	}
	out: strings.Builder
	strings.write_string(&out,".section .custom_section.footbag.bom,\"\",@\n")
	for v in words { fmt.sbprintf(&out,".int 0x%08x\n",v) }
	return strings.to_string(out),""
}
