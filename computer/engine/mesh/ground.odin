package mesh

// Two 12-bit octahedral coordinates fit exactly in a float. Bias the
// first lane above ordinary normals. Keep both UVs for deck textures.
ground_normal :: proc(dst: []byte, n: [3]f32, sky: u32) {
	ax,az := abs(n.x),abs(n.z)
	length := ax+az+abs(n.y)
	x,z: f32
	if length > 0 {
		if n.y < 0 {
			x = (1-az/length)*(-1 if n.x < 0 else 1)
			z = (1-ax/length)*(-1 if n.z < 0 else 1)
		} else {
			x,z = n.x/length,n.z/length
		}
	}
	u,v := u32(2047.5+x*2047),u32(2047.5+z*2047)
	put_float(dst,f32(2+u+(v<<12)))
	put_float(dst[4:],f32(sky>>24)/255)
	put_float(dst[8:],f32(sky&0xffffff))
}
