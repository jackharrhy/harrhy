package terrain

// Expose stone across steep faces and gravel on broken ground. Transfer
// only the turf fraction so the road, apron and existing rock keep their
// coverage. Sampling world metres keeps the pattern continuous across tiles.
weather :: proc(m: Mesh, seed: i32, amount: f32) {
	strength := clamp(amount,0,1)
	for p,i in m.verts {
		w := &m.colors[i]
		if w.r <= 0 { continue }
		q := Vec2{p.x+0.36*p.z,p.z-0.36*p.x}
		q += warp(q,0.008,13,seed+173)
		bed := fbm(q*Vec2{0.65,1.35},seed,0,1,0.019,3)
		fleck := fbm(q,seed+53,0,1,0.057,2)
		grade := 1-m.normals[i].y
		rock := smoothstep(0.04,0.31,grade+0.105*bed+0.025*fleck)
		dry := smoothstep(0.15,0.62,bed+0.29*fleck)
		chips := (1-rock)*(0.48*dry+0.18*rock)
		free := w.r*strength
		w^ += [4]f32{-rock-chips,rock,chips,0}*free
		// Broad variations in the turf's light response survive minification.
		v := &m.uv2s[i]
		v.y = clamp(v.y+free*(0.65*bed+0.25*fleck),0.05,1)
	}
}
