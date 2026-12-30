// Shared target for cold bakes and live compilation. File capacity follows
// the SDK host offer. Transfer sizes describe individual GPU / RPC packets.
package author

import fe "../../core/abi"
import "../cartridge"
import "../compiler"
import "../print"
import "../panel"

// FBM1 rates are millions of Wasm fuel units. The host grants the rate.
// A CPU preference must not be encoded as a high minimum to select a host.
Fuel_Request :: struct {
    minimum, preferred: u32,
}

Profile :: struct {
    init_fuel, tick_fuel: Fuel_Request,
	room: compiler.Limits,
	package_limits: cartridge.Limits,
	settings: Settings,
}

game_profile :: proc() -> Profile {
	frame :: min(fe.MAX_MESH_BYTES,fe.MAX_TX-24)
	file :: fe.PREFER_HOST_KIB*1024
	return {
        init_fuel = {16,512}, tick_fuel = {8,512},
		room = {frame=frame, tx=fe.MAX_TX, file=file, instances=fe.MAX_FRAME_INSTANCES, batch=fe.MAX_INSTANCES_PER_BATCH, response=fe.MAX_RESPONSE, scratch=fe.MAX_DYNAMIC_TRIS_BYTES},
		package_limits = {
			sheets={side=128, upload=fe.MAX_TEX_UPLOAD_BYTES, edge=fe.MAX_TEXTURE_EDGE, file=file},
			texture=fe.MAX_TEX_UPLOAD_BYTES, instances=fe.MAX_FRAME_INSTANCES, commands=fe.MAX_DECODED/256, pcm=fe.MAX_PCM_FRAMES, response=fe.MAX_RESPONSE, upload=fe.MAX_DYNAMIC_TRIS_BYTES,
			print_width=print.WIDTH,
		},
		settings = {scripts=panel.Script_Limits, texture=fe.MAX_TEX_UPLOAD_BYTES},
	}
}
