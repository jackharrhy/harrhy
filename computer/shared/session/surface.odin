package stitch_session

import "core:math"

Surface :: struct {
	logical, rgba, indexed, previous: [2]u32,
	dpr: u32,
	idle, published, previous_3d, explicit_images, images, buffers, passes, draws, uploads: bool,
	mesh_upload, meshes, camera, surfaces, slug, composites, programs, palette, dirty_slug: bool,
	can_capture, temporary, secret: bool,
}
Presentation :: struct {
	size: [2]u32,
	scene, visible, resize, barrier, poster: bool,
}

@(private)
extent :: proc(f: ^Surface, scene: bool) -> [2]u32 {
	if !scene {
		if min(f.rgba[0], f.rgba[1]) > 0 { return f.rgba }
		if min(f.indexed[0], f.indexed[1]) > 0 { return f.indexed }
	}
	scale := f64(f.dpr)/100
	// A density bound applies uniformly to both axes.
	scale = min(scale, f64(max(u32))/f64(max(f.logical[0],f.logical[1],1)))
	size: [2]u32
	for &v,i in size { v = max(1,u32(math.round(f64(f.logical[i])*scale))) }
	return size
}

present :: proc(f: ^Surface) -> Presentation {
	texture := f.rgba != {} || f.indexed != {}
	gpu := f.buffers || f.passes || f.draws || f.uploads
	active := gpu || f.images || f.mesh_upload || f.meshes || f.camera || f.explicit_images && texture
	scene := f.previous_3d || active
	size := extent(f,scene)
	visible := !f.idle && (active || texture || f.surfaces || f.slug || f.composites)
	barrier := f.programs || f.surfaces || f.mesh_upload || f.uploads || f.buffers || f.passes ||
	           scene && texture || f.palette || f.dirty_slug
	return {
		size=size, scene=scene, visible=visible,
		resize=visible && (!f.published || size != f.previous),
		barrier=visible && barrier,
		poster=visible && !scene && f.can_capture && !f.temporary && !f.secret && min(f.rgba[0],f.rgba[1]) != 0,
	}
}
