package lighting

import "../../core/kv3"
import "../irradiance"

// Board registers and the cartridge's live sky table share this order.
PRESETS :: [?]string{"coastal_clear","overcast","studio","dusk"}

environment :: proc(id: string) -> (Sky, Optics) {
	b: kv3.Builder
	root := kv3.begin(&b,"",.Object)
	kv3.put_text(&b,"preset",id)
	kv3.finish(&b,root)
	env := sky(b.nodes[:])
	return env,optics(b.nodes[:],&env)
}

sun_color :: proc(env: ^Sky) -> (rgba: [4]byte) {
	irradiance.radiance(rgba[:],env.sun.rgb*env.sun.energy)
	return
}
