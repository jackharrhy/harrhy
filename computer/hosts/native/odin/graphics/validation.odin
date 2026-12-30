// The shared FE validator owns admission. These checks protect the device
// boundary and standalone callers of the mesh inspection API.
package graphics

import "base:intrinsics"
import "core:encoding/endian"
import "core:simd"

finite :: proc(x: f32) -> bool { return transmute(u32)x & 0x7f80_0000 != 0x7f80_0000 }

word :: proc(b: []byte, offset: int) -> u32 {
	v, _ := endian.get_u32(b[offset:], .Little)
	return v
}

number :: proc(b: []byte, offset: int) -> f32 {
	return transmute(f32)word(b, offset)
}

// Transactions may start at any byte. Check the entire load before reading.
@(private)
words4 :: proc(b: []byte) -> simd.u32x4 {
	v := intrinsics.unaligned_load((^simd.u32x4)(raw_data(b[:16])))
	when ODIN_ENDIAN == .Big { return simd.byte_swap(v) }
	return v
}

// IEEE magnitudes sort as unsigned integers, with infinities and NaNs last.
@(private)
magnitudes :: proc(bits: simd.u32x4) -> simd.u32x4 {
	return bits & 0x7fff_ffff
}

mesh :: proc(id, nv, ni: u32, vertices, indices: []byte) -> string {
	if id == 0 { return "3D mesh_id must be nonzero" }
	if nv == 0 { return "3D mesh count out of range" }
	if len(vertices) != int(nv)*36 || len(indices) != int(ni)*4 { return "3D mesh vertex/index byte length mismatch" }
	peak: simd.u32x4
	for i := 0; i < len(vertices); i += 36 {
		// The ninth word is packed colour.
		peak = simd.max(peak, magnitudes(words4(vertices[i:])))
		peak = simd.max(peak, magnitudes(words4(vertices[i+16:])))
	}
	if simd.reduce_max(peak) >= 0x7f80_0000 { return "3D mesh vertex contains non-finite float" }
	highest: simd.u32x4
	i := 0
	for ; i+16 <= len(indices); i += 16 {
		highest = simd.max(highest, words4(indices[i:]))
	}
	if simd.reduce_max(highest) >= nv { return "3D mesh index out of bounds" }
	for ; i < len(indices); i += 4 {
		if word(indices, i) >= nv { return "3D mesh index out of bounds" }
	}
	return ""
}

// Flags are checked by the common FE implementation, including standalone
// probes. The batch itself uses ten floats, four tint bytes and zero padding.
instances :: proc(id, count: u32, b: []byte) -> string {
	if id == 0 || count == 0 || len(b) != int(count)*48 { return "invalid 3D draw batch" }
	for i := 0; i < len(b); i += 48 {
		if word(b, i+44) != 0 { return "3D instance pad0 must be zero" }
		// Overlap the two ends of the quaternion to cover exactly ten floats.
		rotation := words4(b[i+12:])
		ends := simd.max(magnitudes(words4(b[i:])), magnitudes(words4(b[i+24:])))
		if simd.reduce_max(simd.max(ends, magnitudes(rotation))) >= 0x7f80_0000 {
			return "3D instance contains non-finite float"
		}
		q := transmute(simd.f32x4)rotation
		n := simd.reduce_add_ordered(q*q)
		if !(finite(n) && n > 0) { return "3D instance quaternion must be non-zero" }
	}
	return ""
}

camera :: proc(f: [9]f32) -> string {
	for x in f {
		if !finite(x) { return "3D camera contains non-finite float" }
	}
	if f[6] <= 0 || f[6] >= 180 || f[7] <= 0 || f[8] <= f[7] { return "3D camera frustum bounds invalid" }
	return ""
}
