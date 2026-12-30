// Restricted WGSL on verified, instantiated tree CFGs. Empty entry selects the
// entire pipeline. Namespace private identifiers by its first entry so several
// independent pipelines can share a WebGPU shader module.
#include "skd_gen.h"
#include "skd_math.h"
#include "skd_verify_bounded_cost.h"

enum { ACCESS_READ = 1, ACCESS_WRITE = 2, ACCESS_ATOMIC = 4 };

typedef struct WGSL {
	SKDGenerator base;
	SKDString prefix;
	SKDBool device, pass, layers, returned;
	const SKDType* structs[256];
	SKDLength count;
	SKDUint32 contexts;
	SKDUint8* access;
	SKDBool* used;
	SKDUint32* pending;
	SKDLength length;
} WGSL;

typedef struct Block {
	SKDIRInsts joins, heads, exits;
	SKDLength arm, depth;
} Block;

#define FAIL(...) skd_fail(w->base.ctx, SKD_STATUS_GEN, "WGSL: " __VA_ARGS__)
#define OUT(...) skd_fmt(w->base.stream, __VA_ARGS__)
#define TEXT(s) skd_stream_print(w->base.stream, SKD_STRING(s))
#define TYPE(v) skd_gen_type_of(&w->base, (v))
#define ARG(i, k) skd_gen_operand_type(&w->base, (i), (k))
#define FN (w->base.function)

#include "fe_wgsl.h"

static SKDString scalar(WGSL* w, SKDScalarType s) {
	if (s.bits == 32) {
		switch (s.kind) {
		case SKD_SCALAR_KIND_FLOAT: return SKD_STRING("f32");
		case SKD_SCALAR_KIND_SINT: return SKD_STRING("i32");
		case SKD_SCALAR_KIND_UINT: return SKD_STRING("u32");
		case SKD_SCALAR_KIND_BOOL: return SKD_STRING("bool");
		default: break;
		}
	}
	FAIL("unsupported scalar '{}'", skd_type_scalar_name(s));
	return SKD_STRING("");
}

static void type(WGSL* w, const SKDType* t) {
	switch (t->kind) {
	case SKD_TYPE_KIND_SCALAR:
		OUT("{}", scalar(w, skd_type_scalar_of(t)));
		return;
	case SKD_TYPE_KIND_VECTOR: {
		const SKDUint32 lanes = skd_type_lanes(t);
		if (lanes < 2 || lanes > 4) FAIL("vector width");
		OUT("vec{}<{}>", lanes, scalar(w, skd_type_scalar_of(t)));
		return;
	}
	case SKD_TYPE_KIND_MATRIX: {
		const SKDUint32 c = skd_type_cols(t), r = skd_type_rows(t);
		if (c < 2 || c > 4 || r < 2 || r > 4 || skd_type_scalar_part(t) != &SKD_TYPE_F32) {
			FAIL("unsupported matrix '{}'", t);
		}
		OUT("mat{}x{}<f32>", c, r);
		return;
	}
	case SKD_TYPE_KIND_STRUCT:
		if (w->device && t == skd_type_result(FN->symbol.type)) {
			if (FN->stage == SKD_IR_STAGE_VERTEX) TEXT("Pixel");
			else if (FN->stage == SKD_IR_STAGE_FRAGMENT) fe_colors(w);
			else TEXT("vec4f");
			return;
		}
		for (SKDLength i = 0; i < w->count; i++) {
			if (w->structs[i] == t) {
				OUT("{}_T{}", w->prefix, i);
				return;
			}
		}
		break;
	case SKD_TYPE_KIND_ARRAY:
		TEXT("array<");
		type(w, skd_type_elem(t));
		if (skd_type_length(t)) OUT(", {}", skd_type_length(t));
		TEXT(">");
		return;
	default: break;
	}
	FAIL("unsupported type '{}'", t);
}

static void declare(WGSL* w, const SKDType* t) {
	t = skd_type_unarray(skd_type_nonref(t));
	if (t->kind != SKD_TYPE_KIND_STRUCT) return;
	for (SKDLength i = 0; i < w->count; i++) {
		if (w->structs[i] == t) return;
	}
	if (!skd_type_length(t) || skd_type_layout(t) == SKD_LAYOUT_SCALAR) {
		FAIL("unsupported layout '{}'", t);
	}
	for (SKDLength i = 0; i < skd_type_length(t); i++) {
		declare(w, skd_type_member(t, i));
	}
	if (w->count == SKD_COUNTOF(w->structs)) FAIL("too many structures");
	OUT("struct {}_T{} {{\n", w->prefix, w->count);
	w->structs[w->count++] = t;
	for (SKDLength i = 0; i < skd_type_length(t); i++) {
		const SKDType* const member = skd_type_member(t, i);
		TEXT("    ");
		if (skd_type_layout(t) != SKD_LAYOUT_NONE) {
			if (skd_type_is_bool(skd_type_unarray(member))) FAIL("boolean buffer field");
			const SKDUint64 end = i + 1 < skd_type_length(t) ? skd_layout_offset(t, i + 1) : t->size;
			const SKDUint64 size = end - skd_layout_offset(t, i);
			if (!i && skd_type_align(t) > skd_type_align(member)) OUT("@align({}) ", skd_type_align(t));
			if (size > member->size) OUT("@size({}) ", size);
		}
		OUT("m{}: ", i);
		type(w, member);
		TEXT(",\n");
	}
	TEXT("}\n\n");
}

static void buffer_type(WGSL* w, const SKDType* t, SKDBool uniform) {
	if (skd_type_has_handles(t) || (uniform && skd_type_is_runtime_sized(t))) {
		FAIL("invalid buffer contents");
	}
	const SKDType* const leaf = skd_type_unarray(t);
	if ((skd_type_is_lane(leaf) && skd_type_scalar_of(leaf).kind == SKD_SCALAR_KIND_BOOL)
	 || (uniform && !skd_layout_fits(t, SKD_LAYOUT_STD140))) {
		FAIL("incompatible buffer layout '{}'", t);
	}
	if (leaf->kind == SKD_TYPE_KIND_STRUCT) {
		const SKDLayoutRule layout = skd_type_layout(leaf);
		if (layout != SKD_LAYOUT_STD140 && (uniform || layout != SKD_LAYOUT_STD430)) {
			FAIL("unsupported buffer layout '{}'", leaf);
		}
	}
	type(w, t);
}

static void resources(WGSL* w) {
	const SKDIRGlobals globals = w->base.module->globals;
	const SKDIRBindCounts counts = skd_ir_bind_counts(w->base.module);
	for skd_slice_enumerate(i, globals) {
		const SKDIRGlobal* const g = skd_slice_load(globals, i);
		if (g->storage == SKD_IR_STORAGE_CONSTANT) continue;
		if (w->pass && g->storage == SKD_IR_STORAGE_WORKGROUP) continue;
		if (g->storage != SKD_IR_STORAGE_BOUND) FAIL("workgroup globals unsupported");
		const SKDIRBinding b = g->binding;
		const SKDType* const t = g->symbol.type;
		const SKDUint64 slot = skd_ir_bind_slot(counts, b);
		if (slot > 65535) FAIL("binding out of range");
		switch (b.kind) {
		case SKD_IR_BIND_STORAGE: case SKD_IR_BIND_CONSTANT:
			declare(w, t);
			if (w->pass) OUT("@group(0) @binding({}) var<", b.number);
			else if (w->layers && b.kind == SKD_IR_BIND_CONSTANT && b.number == 1) TEXT("@group(3) @binding(0) var<");
			else OUT("@group(0) @binding({}) var<", slot);
			if (b.kind == SKD_IR_BIND_CONSTANT) TEXT("uniform");
			else if (w->access[i] & (ACCESS_WRITE|ACCESS_ATOMIC)) TEXT("storage, read_write");
			else TEXT("storage, read");
			OUT("> {}_g{}: ", w->prefix, i);
			if (w->access[i] & ACCESS_ATOMIC) TEXT("array<atomic<u32>>");
			else buffer_type(w, t, b.kind == SKD_IR_BIND_CONSTANT);
			break;
		case SKD_IR_BIND_IMAGE:
			if (!w->pass || skd_type_as_image(t)->dimensions != 2 || skd_type_texel(t).kind != SKD_SCALAR_KIND_FLOAT || skd_type_texel(t).bits != 32
			 || skd_type_is_layered(t) || skd_type_is_multisampled(t)) FAIL("unsupported storage image");
			OUT("@group(0) @binding({}) var {}_g{}: texture_storage_2d<rgba8unorm, write>", b.number, w->prefix, i);
			break;
		case SKD_IR_BIND_TEXTURE:
			// Host pass slots pack group:binding in nibbles. Depth views are
			// explicit in the host layout, independent of cart texture slots.
			if (w->pass) {
				OUT("@group({}) @binding({}) var {}_g{}: ", b.number/16, b.number%16, w->prefix, i);
				if (b.number == 6) TEXT("texture_depth_2d");
				else if (b.number == 8) TEXT("texture_depth_multisampled_2d");
				else if (b.number == 9) TEXT("texture_multisampled_2d<f32>");
				else OUT("texture_{}d<{}>", skd_type_as_image(t)->dimensions, scalar(w, skd_type_texel(t)));
				break;
			}
			if (!skd_type_is_texture(t) || skd_type_as_image(t)->dimensions != 2
			 || skd_type_is_layered(t) || skd_type_is_multisampled(t)) FAIL("unsupported texture");
			if (w->layers && b.number == 2)
				OUT("@group(3) @binding(1) var {}_g{}: texture_depth_2d", w->prefix, i);
			else OUT("@group(1) @binding({}) var {}_g{}: texture_2d<{}>", slot, w->prefix, i,
			    scalar(w, skd_type_texel(t)));
			break;
		case SKD_IR_BIND_SAMPLER:
			if (t->kind != SKD_TYPE_KIND_SAMPLER) FAIL("unsupported sampler");
			if (w->pass) OUT("@group({}) @binding({}) var {}_g{}: sampler", b.number/16, b.number%16, w->prefix, i);
			else if (w->layers && b.number == 1)
				OUT("@group(3) @binding(2) var {}_g{}: sampler_comparison", w->prefix, i);
			else OUT("@group(2) @binding({}) var {}_g{}: sampler", slot, w->prefix, i);
			break;
		default: FAIL("unsupported binding '{}'", skd_ir_bind_row((SKDIRBind)b.kind)->name);
		}
		TEXT(";\n");
	}
	TEXT("\n");
}

static void literal(WGSL* w, const SKDType* t, SKDUint64 value) {
	if (t->kind != SKD_TYPE_KIND_SCALAR) FAIL("non-scalar literal '{}'", t);
	const SKDScalarType s = skd_type_scalar_of(t);
	(void)scalar(w, s);
	switch (s.kind) {
	case SKD_SCALAR_KIND_UINT: OUT("{}u", (SKDUint32)value); break;
	case SKD_SCALAR_KIND_SINT:
		if ((SKDUint32)value == 0x80000000u) TEXT("(-2147483647i - 1i)");
		else OUT("{}i", (SKDSint32)value);
		break;
	case SKD_SCALAR_KIND_FLOAT:
		if (!skd_f32_is_finite((SKDUint32)value)) FAIL("non-finite literal");
		OUT("{}f", skd_f32_from_bits((SKDUint32)value));
		break;
	default: OUT("{}", (SKDBool)value); break;
	}
}

static void operand(WGSL* w, const SKDIRInst* inst, SKDLength k);

static void member(WGSL* w, const SKDIRInst* inst) {
	const SKDType* const parent = skd_type_nonref(ARG(inst, 0));
	const SKDLength pos = skd_slice_length(skd_ir_operands(inst)) - 1;
	const SKDUint32 i = skd_ir_index(inst, pos);
	if (parent->kind == SKD_TYPE_KIND_STRUCT) {
		if (!skd_ir_is_literal_at(inst, pos)) FAIL("dynamic struct index");
		if (w->device && fe_member(w, inst, i)) return;
		OUT(".m{}", i);
	} else if (skd_ir_is_literal_at(inst, pos)) {
		if (skd_type_length(parent) && i >= skd_type_length(parent)) FAIL("index out of bounds");
		OUT("[{}u]", i);
	} else {
		TEXT("[");
		operand(w, inst, pos);
		TEXT("]");
	}
}

// Access chains are lvalues. Do not take pointers to vector components.
static void value(WGSL* w, SKDIRValue id) {
	const SKDIRInst* const def = skd_ir_value_def(FN, id);
	if (def && skd_ir_opcode(def) == SKD_IR_GLOBAL) {
		const SKDUint32 i = skd_ir_index(def, 0);
		const SKDIRGlobal* const g = skd_slice_load(w->base.module->globals, i);
		if (g->storage == SKD_IR_STORAGE_CONSTANT) FAIL("unlowered constant global");
		if (w->device) fe_resource(w, g, i);
		else if (w->pass && skd_slice_load(w->base.module->globals, i)->storage == SKD_IR_STORAGE_WORKGROUP) OUT("feTile{}", i);
		else OUT("{}_g{}", w->prefix, i);
	} else if (def && skd_ir_opcode(def) == SKD_IR_LAYER) {
		value(w, skd_ir_index(def, 0));
	} else if (def && skd_ir_opcode(def) == SKD_IR_ACCESS) {
		value(w, skd_ir_index(def, 0));
		member(w, def);
	} else {
		OUT("r{}", id);
	}
}

static void operand(WGSL* w, const SKDIRInst* inst, SKDLength k) {
	if (skd_ir_is_literal_at(inst, k)) {
		const SKDIRLiteral v = skd_ir_operand_literal(w->base.module, FN, inst, k);
		literal(w, v.type, v.imm);
	} else {
		value(w, skd_ir_index(inst, k));
	}
}

static void splat(WGSL* w, const SKDIRInst* inst, SKDLength k, const SKDType* to) {
	const SKDBool expand = to->kind == SKD_TYPE_KIND_VECTOR && ARG(inst, k)->kind == SKD_TYPE_KIND_SCALAR;
	if (expand) {
		type(w, to);
		TEXT("(");
	}
	operand(w, inst, k);
	if (expand) TEXT(")");
}

static SKDString symbol(SKDIROpcode op) {
	switch (op) {
#define OP(name, s) case SKD_IR_##name: return SKD_STRING(s)
	OP(IADD, "+"); OP(FADD, "+"); OP(ISUB, "-"); OP(FSUB, "-");
	OP(IMUL, "*"); OP(FMUL, "*"); OP(MFMUL, "*");
	OP(IDIV, "/"); OP(UDIV, "/"); OP(FDIV, "/");
	OP(IREM, "%"); OP(UREM, "%"); OP(FREM, "%");
	OP(BAND, "&"); OP(BOR, "|"); OP(BXOR, "^"); OP(ISHL, "<<"); OP(ISHR, ">>"); OP(USHR, ">>");
	OP(BEQ, "=="); OP(IEQ, "=="); OP(FEQ, "=="); OP(INE, "!="); OP(FNE, "!="); OP(BNE, "!=");
	OP(ILT, "<"); OP(FLT, "<"); OP(ULT, "<"); OP(IGT, ">"); OP(FGT, ">"); OP(UGT, ">");
	OP(ILEQ, "<="); OP(FLEQ, "<="); OP(ULEQ, "<="); OP(IGEQ, ">="); OP(FGEQ, ">="); OP(UGEQ, ">=");
	OP(LAND, "&"); OP(LOR, "|");
	default: return SKD_STRING("");
	}
}

static SKDString builtin(SKDIROpcode op) {
	switch (op) {
	OP(FMIN, "min"); OP(UMIN, "min"); OP(IMIN, "min");
	OP(FMAX, "max"); OP(UMAX, "max"); OP(IMAX, "max");
	OP(FCLAMP, "clamp"); OP(UCLAMP, "clamp"); OP(ICLAMP, "clamp");
	OP(FABS, "abs"); OP(IABS, "abs"); OP(FSQRT, "sqrt"); OP(FCEIL, "ceil"); OP(FFLOOR, "floor");
	OP(FMIX, "mix"); OP(FSMOOTHSTEP, "smoothstep"); OP(FMA, "fma"); OP(FDOT, "dot");
	OP(FLENGTH, "length"); OP(FDIST, "distance"); OP(FFRACT, "fract"); OP(FSTEP, "step");
	OP(FSIN, "sin"); OP(FCOS, "cos"); OP(FPOW, "pow"); OP(FEXP2, "exp2"); OP(FLOG2, "log2");
	OP(FRSQRT, "inverseSqrt"); OP(FEXP, "exp"); OP(FROUND, "round");
	OP(FSIGN, "sign"); OP(FATAN2, "atan2"); OP(FSATURATE, "saturate");
	OP(FNORMALIZE, "normalize"); OP(FCROSS, "cross"); OP(UNPACKUNORM4X8, "unpack4x8unorm");
	OP(PACKUNORM4X8, "pack4x8unorm"); OP(UNPACKUNORM2X16, "unpack2x16unorm");
	OP(DPDX, "dpdx"); OP(DPDY, "dpdy"); OP(FWIDTH, "fwidth");
	OP(ANY, "any"); OP(ALL, "all"); OP(MTRANSPOSE, "transpose");
	OP(BCOUNT, "countOneBits"); OP(ICLZ, "countLeadingZeros"); OP(ICTZ, "countTrailingZeros");
	default: return SKD_STRING("");
#undef OP
	}
}

static void atomic_expression(WGSL* w, const SKDIRInst* inst) {
	const SKDIROpcode op = skd_ir_opcode(inst);
	switch (op) {
	case SKD_IR_ATOMICLOAD: TEXT("atomicLoad"); break;
	case SKD_IR_ATOMICSTORE: TEXT("atomicStore"); break;
	case SKD_IR_ATOMICXCHG: TEXT("atomicExchange"); break;
	case SKD_IR_ATOMICIADD: TEXT("atomicAdd"); break;
	case SKD_IR_ATOMICISUB: TEXT("atomicSub"); break;
	case SKD_IR_ATOMICUMIN: TEXT("atomicMin"); break;
	case SKD_IR_ATOMICUMAX: TEXT("atomicMax"); break;
	case SKD_IR_ATOMICBAND: TEXT("atomicAnd"); break;
	case SKD_IR_ATOMICBOR: TEXT("atomicOr"); break;
	case SKD_IR_ATOMICBXOR: TEXT("atomicXor"); break;
	default: FAIL("unsupported atomic operation");
	}
	TEXT("(&");
	operand(w, inst, 0);
	if (op != SKD_IR_ATOMICLOAD) {
		TEXT(", ");
		operand(w, inst, 1);
	}
	TEXT(")");
}

// Bento selects a layer on the texture. WGSL passes it after coordinates.
static void layer_index(WGSL* w, const SKDIRInst* image) {
	const SKDIRInst* const selected = skd_ir_operand_def(FN, image, 0);
	if (selected && skd_ir_opcode(selected) == SKD_IR_LAYER) {
		TEXT(", i32(");
		operand(w, selected, 1);
		TEXT(")");
	}
}

static void expression(WGSL* w, const SKDIRInst* inst) {
	const SKDIROpcode op = skd_ir_opcode(inst);
	if (skd_ir_is_atomic(op)) {
		atomic_expression(w, inst);
		return;
	}
	if (op == SKD_IR_BARRIER) {
		if (skd_ir_index(inst, 0) != SKD_IR_SCOPE_WORKGROUP || skd_ir_index(inst, 1) != SKD_IR_SCOPE_WORKGROUP)
			FAIL("expected workgroup barrier scope");
		switch (skd_ir_index(inst, 2)) {
		case SKD_IR_SEMANTICS_ACQUIRE_RELEASE | SKD_IR_SEMANTICS_WORKGROUP: TEXT("workgroupBarrier()"); return;
		case SKD_IR_SEMANTICS_ACQUIRE_RELEASE | SKD_IR_SEMANTICS_STORAGE: TEXT("storageBarrier()"); return;
		default: FAIL("expected acquire-release workgroup or storage barrier");
		}
	}
	const SKDType* const t = TYPE(skd_ir_result(inst));
	const SKDLength count = skd_slice_length(skd_ir_operands(inst));
	SKDLength first = skd_ir_names_type(op);
	const SKDString infix = symbol(op), name = builtin(op);
	if (skd_string_length(infix)) {
		const SKDBool shift = op == SKD_IR_ISHL || op == SKD_IR_ISHR || op == SKD_IR_USHR;
		const SKDType* const lhs = ARG(inst, first);
		const SKDType* const rhs = ARG(inst, first + 1);
		if (op == SKD_IR_FMUL && lhs->kind == SKD_TYPE_KIND_MATRIX && rhs->kind == SKD_TYPE_KIND_MATRIX) {
			FAIL("component-wise matrix multiply");
		}
		if (op == SKD_IR_MFMUL) operand(w, inst, first);
		else splat(w, inst, first, lhs->kind == SKD_TYPE_KIND_VECTOR ? lhs : rhs);
		OUT(" {} ", infix);
		if (shift) {
			if (t->kind == SKD_TYPE_KIND_VECTOR) OUT("vec{}<u32>(", skd_type_lanes(t));
			else TEXT("u32(");
			operand(w, inst, first + 1);
			TEXT(")");
		} else if (op == SKD_IR_MFMUL) operand(w, inst, first + 1);
		else splat(w, inst, first + 1, lhs);
		return;
	}
	switch (op) {
	case SKD_IR_LOAD: operand(w, inst, 0); return;
	case SKD_IR_INPUT: {
		const SKDUint32 k = skd_ir_index(inst, 0);
		if (k == SKD_IR_CONTEXT_VERTEXID || k == SKD_IR_CONTEXT_INSTANCEID) OUT("i32(b{})", k);
		else OUT("b{}", k);
		return;
	}
	case SKD_IR_INEG: case SKD_IR_FNEG: case SKD_IR_LNOT: case SKD_IR_BNOT:
		if (op == SKD_IR_LNOT) TEXT("!(");
		else if (op == SKD_IR_BNOT) TEXT("~(");
		else TEXT("-(");
		operand(w, inst, 0);
		TEXT(")");
		return;
	case SKD_IR_SELECT:
		if (!skd_type_is_lane(t)) FAIL("composite select");
		TEXT("select(");
		splat(w, inst, 2, t);
		TEXT(", ");
		splat(w, inst, 1, t);
		TEXT(", ");
		operand(w, inst, 0);
		TEXT(")");
		return;
	case SKD_IR_CONSTRUCT: case SKD_IR_CONVERT:
		type(w, t);
		break;
	case SKD_IR_BITCAST:
		if (!skd_type_is_lane(t) || skd_type_scalar_of(t).kind == SKD_SCALAR_KIND_BOOL) FAIL("bitcast");
		TEXT("bitcast<");
		type(w, t);
		TEXT(">");
		break;
	case SKD_IR_EXTRACT:
		operand(w, inst, 0);
		member(w, inst);
		return;
	case SKD_IR_SHUFFLE:
		operand(w, inst, 0);
		TEXT(".");
		for (SKDUint32 i = 0; i < skd_type_lanes(t); i++) {
			skd_stream_print_char(w->base.stream, "xyzw"[(skd_ir_index(inst, 1) >> (2 * i)) & 3]);
		}
		return;
	case SKD_IR_CALL:
		OUT("{}_fn{}", w->prefix, skd_ir_index(inst, 0));
		first = 1;
		break;
	case SKD_IR_QUERYSIZE:
		if (!skd_type_is_texture(ARG(inst, 0)) && !(w->pass && skd_type_is_image(ARG(inst, 0)))) FAIL("unsupported size query");
		if (skd_type_is_layered(ARG(inst, 0))) TEXT("vec3u(");
		TEXT("textureDimensions(");
		operand(w, inst, 0);
		if (count == 2) { TEXT(", "); operand(w, inst, 1); }
		TEXT(")");
		if (skd_type_is_layered(ARG(inst, 0))) {
			TEXT(", textureNumLayers(");
			operand(w, inst, 0);
			TEXT("))");
		}
		return;
	case SKD_IR_QUERYLEVELS:
		if (!skd_type_is_texture(ARG(inst, 0))) FAIL("unsupported level query");
		TEXT("textureNumLevels(");
		operand(w, inst, 0);
		TEXT(")");
		return;
	case SKD_IR_IMGLOAD: {
		const SKDBool depth = fe_is_depth(w, inst);
		if (!skd_type_is_texture(ARG(inst, 0))) FAIL("storage image load");
		if (depth) TEXT("vec4f(");
		TEXT("textureLoad(");
		operand(w, inst, 0);
		TEXT(", ");
		operand(w, inst, 1);
		layer_index(w, inst);
		TEXT(", ");
		if (count == 3) operand(w, inst, 2);
		else TEXT("0");
		TEXT(")");
		if (depth) TEXT(", 0., 0., 1.)");
		return;
	}
	case SKD_IR_SAMPLECMP: case SKD_IR_SAMPLECMPLOD: {
		const SKDBool level = op == SKD_IR_SAMPLECMPLOD;
		const SKDIRInst* const pair = skd_ir_operand_def(FN, inst, 0);
		if (!pair || skd_ir_opcode(pair) != SKD_IR_SAMPLED || !fe_is_depth(w, pair)
		 || count != 4u + level || skd_ir_index(inst, 3) != (level ? SKD_IR_IMAGE_LEVEL : 0))
			FAIL("compare requires a retained 2D depth texture and reference");
		if (!level && FN->stage != SKD_IR_STAGE_FRAGMENT)
			FAIL("non-fragment comparison requires std::Level { 0.0 }");
		if (level && (!skd_ir_is_literal_at(inst, 4)
		 || skd_ir_operand_literal(w->base.module, FN, inst, 4).imm != 0))
			FAIL("depth comparison requires level zero");
		if (level) TEXT("textureSampleCompareLevel(");
		else TEXT("textureSampleCompare(");
		operand(w, pair, 0);
		TEXT(", ");
		operand(w, pair, 1);
		TEXT(", ");
		operand(w, inst, 1);
		layer_index(w, pair);
		TEXT(", ");
		operand(w, inst, 2);
		TEXT(")");
		return;
	}
	case SKD_IR_SAMPLE: case SKD_IR_SAMPLELOD: {
		const SKDBool level = op == SKD_IR_SAMPLELOD && skd_ir_index(inst, 2) == SKD_IR_IMAGE_LEVEL;
		const SKDBool grad = op == SKD_IR_SAMPLELOD && skd_ir_index(inst, 2) == SKD_IR_IMAGE_GRAD;
		if (w->device && !level && !grad && FN->stage != SKD_IR_STAGE_FRAGMENT)
			FAIL("non-fragment sampling requires an explicit std::Level or std::Grad");
		const SKDIRInst* const pair = skd_ir_operand_def(FN, inst, 0);
		if (!pair || skd_ir_opcode(pair) != SKD_IR_SAMPLED || count != 3u + level + 2u * grad
		 || (op == SKD_IR_SAMPLE && skd_ir_index(inst, 2) != 0)
		 || (op == SKD_IR_SAMPLELOD && !level && !grad)
		 || skd_type_texel_type(ARG(pair, 0)) != &SKD_TYPE_F32) FAIL("unsupported texture sample");
		const SKDBool depth = fe_is_depth(w, pair);
		if (depth) {
			const SKDIRInst* const filter = skd_ir_operand_def(FN, pair, 1);
			if (!filter || skd_ir_opcode(filter) != SKD_IR_GLOBAL
			 || !fe_named(skd_slice_load(w->base.module->globals, skd_ir_index(filter, 0))->symbol.name, "nearest"))
				FAIL("depth sampling requires io.nearest");
		}
		if (depth) TEXT("vec4f(");
		if (level) TEXT("textureSampleLevel(");
		else if (grad) TEXT("textureSampleGrad(");
		else TEXT("textureSample(");
		operand(w, pair, 0);
		TEXT(", ");
		operand(w, pair, 1);
		TEXT(", ");
		operand(w, inst, 1);
		layer_index(w, pair);
		if (level) {
			TEXT(", ");
			if (depth) TEXT("i32(");
			operand(w, inst, 3);
			if (depth) TEXT(")");
		} else if (grad) {
			TEXT(", ");
			operand(w, inst, 3);
			TEXT(", ");
			operand(w, inst, 4);
		}
		TEXT(")");
		if (depth) TEXT(", 0., 0., 1.)");
		return;
	}
	default:
		if (!skd_string_length(name)) FAIL("unsupported operation '{}'", SKD_IR_OPCODES[op].name);
		OUT("{}", name);
	}
	TEXT("(");
	for (SKDLength i = first; i < count; i++) {
		if (i > first) TEXT(", ");
		if (skd_string_length(name) && op != SKD_IR_UNPACKUNORM4X8 && op != SKD_IR_UNPACKUNORM2X16 && op != SKD_IR_PACKUNORM4X8) splat(w, inst, i, t);
		else operand(w, inst, i);
	}
	TEXT(")");
}

static void indent(WGSL* w, Block b) {
	skd_stream_print_repeat(w->base.stream, ' ', b.depth * 4);
}

static SKDIRInsts phis(const SKDIRBlock* block, SKDLength start) {
	const SKDIRInsts list = { skd_slice_data(block->insts) + start, skd_ir_count_phis(block, start) };
	return list;
}

static void variables(WGSL* w, Block b, SKDIRInsts list, SKDBool init) {
	for skd_slice_each(const SKDIRSlot, s, list) {
		const SKDIRValue id = skd_ir_result(s->inst);
		indent(w, b);
		OUT("var r{}: ", id);
		type(w, TYPE(id));
		if (init) {
			TEXT(" = ");
			operand(w, s->inst, 0);
		}
		TEXT(";\n");
	}
}

// A back edge can permute any number of header values. Read all incoming
// values first, even when a copy would appear redundant in isolation.
static void assign(WGSL* w, Block b, SKDIRInsts list, SKDLength edge, SKDBool parallel) {
	for skd_slice_each(const SKDIRSlot, s, list) {
		indent(w, b);
		if (parallel) TEXT("let next_");
		OUT("r{} = ", skd_ir_result(s->inst));
		operand(w, s->inst, edge);
		TEXT(";\n");
	}
	if (parallel) {
		for skd_slice_each(const SKDIRSlot, s, list) {
			const SKDIRValue id = skd_ir_result(s->inst);
			indent(w, b);
			OUT("r{} = next_r{};\n", id, id);
		}
	}
}

static void block_body(WGSL* w, Block b, const SKDIRBlock* block) {
	for (; block; block = skd_ir_next(FN, block)) {
		for skd_slice_enumerate(i, block->insts) {
			const SKDIRInst* const inst = skd_slice_load(block->insts, i).inst;
			const SKDIROpcode op = skd_ir_opcode(inst);
			const SKDIRValue id = skd_ir_result(inst);
			const SKDUint32 results = skd_ir_result_count(w->base.module, FN, inst);
			if (op == SKD_IR_BARRIER && (b.depth != 1 || w->returned))
				FAIL("grid barriers must be top-level and precede any return");
			if (results > 1) FAIL("multiple results in '{}'", SKD_IR_OPCODES[op].name);
			switch (op) {
			case SKD_IR_NOP: case SKD_IR_BR: case SKD_IR_PHI: case SKD_IR_ACCESS:
			case SKD_IR_GLOBAL: case SKD_IR_SAMPLED: case SKD_IR_LAYER:
				continue;
			case SKD_IR_IF: {
				Block child = b;
				child.depth++;
				child.joins = phis(block, i + 1);
				variables(w, b, child.joins, false);
				indent(w, b);
				TEXT("if (");
				operand(w, inst, 0);
				TEXT(") {\n");
				child.arm = 0;
				block_body(w, child, skd_ir_block(FN, inst, 0));
				const SKDIRBlock* const other = skd_ir_block(FN, inst, 1);
				if (skd_slice_length(child.joins) || skd_slice_length(other->insts) != 1
				 || skd_ir_opcode(skd_ir_block_tail(other)) != SKD_IR_YIELD) {
					indent(w, b);
					TEXT("} else {\n");
					child.arm = 1;
					block_body(w, child, other);
				}
				indent(w, b);
				TEXT("}\n");
				continue;
			}
			case SKD_IR_LOOP: {
				const SKDIRBlock* const body = skd_ir_block(FN, inst, 0);
				Block child = b;
				child.depth++;
				child.heads = phis(body, 0);
				child.exits = phis(block, i + 1);
				variables(w, b, child.heads, true);
				variables(w, b, child.exits, false);
				indent(w, b);
				// Keep the original exits and PHI writes. A private counter also
                // bounds each back edge when loading an external package.
                if (w->device || skd_string_equal(w->base.options->environment, SKD_STRING("cart_surface"))) {
                    const SKDUint64 visits = skd_loop_visits(FN, body, w->base.ctx);
                    if (!visits || visits > 0xffffffffu) FAIL("loop bound cannot be represented");
                    OUT("for(var feTrip{}=0u;feTrip{}<{}u;feTrip{}++) ", b.depth,b.depth,(SKDUint32)visits,b.depth);
                    TEXT("{\n");
                } else TEXT("loop {\n");
				block_body(w, child, body);
				indent(w, b);
				TEXT("}\n");
				continue;
			}
			case SKD_IR_YIELD: assign(w, b, b.joins, b.arm, false); continue;
			case SKD_IR_BREAK:
				assign(w, b, b.exits, skd_ir_index(inst, 0), false);
				indent(w, b);
				TEXT("break");
				break;
			case SKD_IR_CONTINUE:
				assign(w, b, b.heads, skd_ir_index(inst, 0) + 1, true);
				indent(w, b);
				TEXT("continue");
				break;
			case SKD_IR_KILL:
				indent(w, b);
				TEXT("discard");
				break;
			case SKD_IR_RETURN:
				w->returned = true;
				indent(w, b);
				TEXT("return");
				if (w->device && fe_named(FN->symbol.name, "kernel")) TEXT(" result");
				else if (!w->device && skd_slice_length(FN->outputs)) {
					OUT(" {}_Out(", FN->symbol.name);
					for skd_slice_enumerate(k, FN->outputs) {
						if (k) TEXT(", ");
						operand(w, inst, 0);
						OUT(".m{}", k);
					}
					TEXT(")");
				} else if (skd_slice_length(skd_ir_operands(inst))) {
					TEXT(" ");
					operand(w, inst, 0);
				}
				break;
			case SKD_IR_UNDEF: case SKD_IR_ALLOCA:
				indent(w, b);
				OUT("var r{}: ", id);
				type(w, skd_type_nonref(TYPE(id)));
				break;
			case SKD_IR_IMGSTORE:
				if (!w->pass || skd_slice_length(skd_ir_operands(inst)) != 3) FAIL("unsupported image store");
				indent(w, b);
				TEXT("textureStore(");
				operand(w, inst, 0);
				TEXT(", ");
				operand(w, inst, 1);
				TEXT(", ");
				operand(w, inst, 2);
				TEXT(")");
				break;
			case SKD_IR_STORE:
				indent(w, b);
				operand(w, inst, 0);
				TEXT(" = ");
				operand(w, inst, 1);
				break;
			case SKD_IR_INSERT:
				indent(w, b);
				OUT("var r{} = ", id);
				operand(w, inst, 0);
				TEXT(";\n");
				indent(w, b);
				OUT("r{}", id);
				member(w, inst);
				TEXT(" = ");
				operand(w, inst, 1);
				break;
			default:
				indent(w, b);
				if (results) {
					OUT("let r{}: ", id);
					type(w, TYPE(id));
					TEXT(" = ");
				}
				expression(w, inst);
			}
			TEXT(";\n");
		}
	}
}

static void location(WGSL* w, SKDIRBinding b) {
	if (b.sampling != SKD_IR_SAMPLING_CENTER || b.flags) FAIL("unsupported IO modifiers");
	if (b.kind == SKD_IR_BIND_BUILTIN) {
		if (b.number == SKD_IR_BUILTIN_POSITION) TEXT("@builtin(position) ");
		else if (b.number == SKD_IR_BUILTIN_DEPTH) TEXT("@builtin(frag_depth) ");
		else FAIL("unsupported output builtin");
	} else if (b.kind == SKD_IR_BIND_LOCATION || b.kind == SKD_IR_BIND_ATTRIBUTE
	        || b.kind == SKD_IR_BIND_COLOR) {
		OUT("@location({}) ", b.number);
		if (b.interpolate == SKD_IR_INTERPOLATE_FLAT) TEXT("@interpolate(flat) ");
		else if (b.interpolate == SKD_IR_INTERPOLATE_NO_PERSPECTIVE) TEXT("@interpolate(linear) ");
	} else FAIL("unsupported stage binding");
}

static void context(WGSL* w, SKDUint32 k) {
	switch (k) {
#define INPUT(kind, name, t) case SKD_IR_CONTEXT_##kind: OUT("@builtin(" name ") b{}: " t, k); break
	INPUT(VERTEXID, "vertex_index", "u32");
	INPUT(INSTANCEID, "instance_index", "u32");
	INPUT(FRAGCOORD, "position", "vec4<f32>");
	INPUT(FRONTFACING, "front_facing", "bool");
	INPUT(DISPATCHTHREADID, "global_invocation_id", "vec3<u32>");
	INPUT(WORKGROUPTHREADID, "local_invocation_id", "vec3<u32>");
	INPUT(WORKGROUPTHREADINDEX, "local_invocation_index", "u32");
	INPUT(WORKGROUPID, "workgroup_id", "vec3<u32>");
	INPUT(WORKGROUPCOUNT, "num_workgroups", "vec3<u32>");
#undef INPUT
	default: FAIL("unsupported input builtin");
	}
}

static SKDBool collect(void* data, SKDIRInst* inst) {
	WGSL* const w = data;
	const SKDIROpcode op = skd_ir_opcode(inst);
	if (op == SKD_IR_INPUT) {
		if (!FN->stage) FAIL("builtin in helper");
		w->contexts |= 1u << skd_ir_index(inst, 0);
	} else if (op == SKD_IR_CALL) {
		const SKDUint32 id = skd_ir_index(inst, 0);
		if (!w->used[id]) {
			w->pending[w->length++] = id;
			w->used[id] = true;
		}
	} else if (op == SKD_IR_LOAD || op == SKD_IR_STORE || skd_ir_is_atomic(op)) {
		const SKDIRValue root = skd_ir_handle_root(FN, skd_ir_index(inst, 0));
		const SKDIRInst* const def = skd_ir_value_def(FN, root);
		if (!def || skd_ir_opcode(def) != SKD_IR_GLOBAL) {
			if (skd_ir_is_atomic(op)) FAIL("expected atomic array");
			if (!def && op == SKD_IR_STORE) FAIL("unresolved store");
			return true;
		}
		const SKDUint32 id = skd_ir_index(def, 0);
		if (skd_ir_is_atomic(op)) {
			const SKDIRGlobal* const g = skd_slice_load(w->base.module->globals, id);
			const SKDBool tile = g->storage == SKD_IR_STORAGE_WORKGROUP;
			if ((!w->device && !w->pass) || skd_type_nonref(ARG(inst, 0)) != &SKD_TYPE_U32)
				FAIL("expected atomic u32 array element");
			if (!w->pass && !tile && !fe_named(g->symbol.name, "words")) FAIL("expected writable atomic output");
			const SKDLength n = skd_slice_length(skd_ir_operands(inst));
			if (skd_ir_index(inst, n-2) != (tile ? SKD_IR_SCOPE_WORKGROUP : SKD_IR_SCOPE_DISPATCH)
			 || skd_ir_index(inst, n-1)) FAIL("expected relaxed atomic with matching memory scope");
			w->access[id] |= ACCESS_ATOMIC;
		} else {
			w->access[id] |= op == SKD_IR_LOAD ? ACCESS_READ : ACCESS_WRITE;
		}
		if ((w->access[id] & ACCESS_ATOMIC) && w->access[id] != ACCESS_ATOMIC)
			FAIL("mixed plain and atomic access to the same array");
	}
	return true;
}

static void function(WGSL* w, SKDUint32 id, SKDUint32 contexts) {
	const SKDIRFunction* const fn = skd_slice_load(w->base.module->functions, id);
	const SKDType* const ret = skd_type_result(fn->symbol.type);
	const SKDTypes params = skd_type_params(fn->symbol.type);
	FN = fn;
	w->returned = false;
	if (fn->modes || skd_slice_length(fn->args) != skd_slice_length(params)) {
		FAIL("unsupported signature or stage mode");
	}
	if (w->device) {
		fe_signature(w, contexts);
		Block body = {0};
		body.depth = 1;
		block_body(w, body, skd_ir_body(fn));
		TEXT("}\n\n");
		return;
	}
	if (!skd_type_is_void(ret)) declare(w, ret);
	for skd_slice_each(const SKDIRValueInfo, v, fn->values) {
		if (v->type) declare(w, v->type);
	}
	if (skd_slice_length(fn->outputs)) {
		OUT("struct {}_Out {{\n", fn->symbol.name);
		for skd_slice_enumerate(i, fn->outputs) {
			TEXT("    ");
			if (!skd_type_is_lane(skd_type_member(ret, i))) FAIL("composite output");
			location(w, skd_slice_load(fn->outputs, i));
			OUT("m{}: ", i);
			type(w, skd_type_member(ret, i));
			TEXT(",\n");
		}
		TEXT("}\n");
	}
	switch (fn->stage) {
	case SKD_IR_STAGE_VERTEX: TEXT("@vertex\n"); break;
	case SKD_IR_STAGE_FRAGMENT: TEXT("@fragment\n"); break;
	case SKD_IR_STAGE_COMPUTE:
		OUT("@compute @workgroup_size({}, {}, {})\n", fn->workgroup[0], fn->workgroup[1], fn->workgroup[2]);
		break;
	case SKD_IR_STAGE_NONE: break;
	default: FAIL("unsupported stage");
	}
	if (fn->stage || w->base.entry == fn) OUT("fn {}(", fn->stage ? fn->symbol.name : w->prefix);
	else OUT("fn {}_fn{}(", w->prefix, id);
	for skd_slice_enumerate(i, params) {
		if (i) TEXT(", ");
		if (fn->stage) {
			if (!skd_type_is_lane(skd_slice_load(params, i))) FAIL("composite input");
			location(w, skd_slice_load(fn->inputs, i));
		}
		OUT("r{}: ", skd_slice_load(fn->args, i));
		type(w, skd_slice_load(params, i));
	}
	SKDBool comma = skd_slice_length(params) != 0;
	for (SKDUint32 i = 0; i < SKD_IR_CONTEXT_COUNT; i++) {
		if (contexts >> i & 1) {
			if (comma) TEXT(", ");
			context(w, i);
			comma = true;
		}
	}
	TEXT(")");
	if (skd_slice_length(fn->outputs)) OUT(" -> {}_Out", fn->symbol.name);
	else if (!skd_type_is_void(ret)) {
		TEXT(" -> ");
		type(w, ret);
	}
	TEXT(" {\n");
	Block block = {0};
	block.depth = 1;
	block_body(w, block, skd_ir_body(fn));
	TEXT("}\n\n");
}

static void generate(SKDStack* stack, void* data) {
	WGSL* const w = data;
	const SKDIRFunctions fns = w->base.module->functions;
	const SKDLength count = skd_slice_length(fns);
	const SKDLength globals = skd_slice_length(w->base.module->globals);
	const SKDAllocator* const allocator = &stack->arena->allocator;
	w->pass = skd_string_equal(w->base.options->environment, SKD_STRING("host_pass"));
	w->layers = skd_string_equal(w->base.options->environment, SKD_STRING("host_layers"));
	w->device = skd_string_equal(w->base.options->environment, SKD_STRING("footbag"));
	w->used = SKD_ALLOC_ARRAY(stack->ctx, allocator, SKDBool, count, true);
	w->access = SKD_ALLOC_ARRAY(stack->ctx, allocator, SKDUint8, globals, true);
	w->pending = skd_alloca_array(stack, SKDUint32, count);
	SKDUint32* const contexts = skd_alloca_array(stack, SKDUint32, count);
	if (skd_string_length(w->base.options->entry)) {
		// A named pure helper can also be linked into a handwritten WGSL stage.
		for skd_slice_each(SKDIRFunction* const, elem, fns) {
			const SKDIRFunction* const fn = *elem;
			if (skd_ir_body(fn) && skd_string_equal(fn->symbol.name, w->base.options->entry)) {
				if (w->base.entry) FAIL("ambiguous WGSL entry");
				w->base.entry = fn;
			}
		}
		if (!w->base.entry) FAIL("missing WGSL entry");
	}
	for skd_slice_enumerate(i, fns) {
		const SKDIRFunction* const fn = skd_slice_load(fns, i);
		if (w->base.entry ? w->base.entry != fn : !fn->stage) continue;
		SKDString name = fn->symbol.name;
		const SKDLength split = skd_string_until(name, SKD_STRING(":"));
		if (!fn->stage && split < skd_string_length(name)) name = skd_string_drop(name, split + 2);
		if (!w->length) w->prefix = name;
		if (skd_string_begins(name, SKD_STRING("__"))
		 || skd_string_until(name, SKD_STRING(":")) != skd_string_length(name)) {
			FAIL("invalid entry name");
		}
		w->used[i] = true;
		w->pending[w->length++] = (SKDUint32)i;
	}
	if (!w->length) FAIL("no entry points");
	for (SKDLength i = 0; i < w->length; i++) {
		FN = skd_slice_load(fns, w->pending[i]);
		skd_gen_check(&w->base, FN);
		w->contexts = 0;
		skd_ir_visit(FN, skd_ir_body(FN), collect, w);
		contexts[i] = w->contexts;
	}
	const SKDIRFunction* vertex = NULL;
	if (w->pass) fe_grid_memory(w);
	if (!w->device) resources(w);
	else if (skd_slice_load(fns, w->pending[0])->stage == SKD_IR_STAGE_VERTEX) {
		if (w->length != 2 || skd_slice_load(fns, w->pending[1])->stage != SKD_IR_STAGE_FRAGMENT)
			FAIL("expected a vertex and fragment pair");
		vertex = skd_slice_load(fns, w->pending[0]);
		fe_interface(w, vertex, skd_slice_load(fns, w->pending[1]));
	}
	for (SKDLength i = 0; i < w->length; i++) function(w, w->pending[i], contexts[i]);
	if (vertex) fe_conversions(w, vertex);
}

SKDStatus skd_gen_wgsl(SKDGenerator base) {
	WGSL w;
	return skd_gen_execute(&w.base, sizeof w, base, generate);
}
