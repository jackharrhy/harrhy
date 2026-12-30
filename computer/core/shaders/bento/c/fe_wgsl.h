/* Lower verified Bento stages to FE functions. The device supplies bindings,
 * launch bounds, vertex pulling and the entry points. No rewriting generated text. */
#include <string.h>
static SKDString fe_text(const char* s) {
    return skd_string_make((SKDUint8*)s, strlen(s));
}

static SKDBool fe_named(SKDString name, const char* s) {
    return skd_string_equal(name, fe_text(s));
}

static void fe_resource(WGSL* w, const SKDIRGlobal* g, SKDUint32 index) {
    if (g->storage == SKD_IR_STORAGE_WORKGROUP) {
        OUT("feTile{}", index);
        return;
    }
    /* Reflect the bound slice itself. A driver can supply this constant
     * directly on targets without a runtime array-length instruction. */
    if (fe_named(g->symbol.name,"draw_id")) {
        TEXT("feDraw.y");
        return;
    }
    if (fe_named(g->symbol.name,"argument_words")) {
        TEXT("arrayLength(&arguments)");
        return;
    }
    static const char* const names[] = {
        "root","point","result","words","data0","data1","arguments","albedo","source","detail","material",
        "source_array","detail_array","source_cube","detail_cube",
        "source_volume","detail_volume","source_cubes","detail_cubes",
        "source_depth","detail_depth","source_depth_array","detail_depth_array",
        "nearest","source_filter","detail_filter",
        "source_compare","detail_compare",
        "feSceneLights","feShadowAtlas","feShadowCompare",
        "feIrradianceVol","feReflections","feSceneLinear"
    };
    for (size_t i = 0; i < SKD_COUNTOF(names); i++) {
        if (fe_named(g->symbol.name, names[i])) {
            OUT("{}", g->symbol.name);
            return;
        }
    }
    FAIL("unknown FE resource '{}'", g->symbol.name);
}

static SKDBool fe_is_depth(WGSL* w, const SKDIRInst* inst) {
    const SKDIRInst* def = skd_ir_image_source(FN, skd_ir_index(inst, 0));
    if (!def || skd_ir_opcode(def) != SKD_IR_GLOBAL) return false;
    const SKDIRGlobal* g = skd_slice_load(w->base.module->globals, skd_ir_index(def, 0));
    if (w->pass) return g->binding.number == 6 || g->binding.number == 8;
    if (!w->device) return w->layers && g->binding.kind == SKD_IR_BIND_TEXTURE && g->binding.number == 2;
    return fe_named(g->symbol.name,"source_depth") || fe_named(g->symbol.name,"detail_depth") ||
           fe_named(g->symbol.name,"source_depth_array") || fe_named(g->symbol.name,"detail_depth_array") ||
           fe_named(g->symbol.name,"feShadowAtlas");
}

static SKDBool fe_member(WGSL* w, const SKDIRInst* inst, SKDUint32 field) {
    static const char* const vertex[] = {"id","instance","local","world","normal","uv","color","tint"};
    static const char* const camera[] = {"view","extent","count","args"};
    static const char* const dispatch[] = {"args","extent","indirect","depth"};
    const SKDIRInst* def = skd_ir_operand_def(FN, inst, 0);
    if (!def || skd_ir_opcode(def) != SKD_IR_GLOBAL) return false;
    const SKDIRGlobal* g = skd_slice_load(w->base.module->globals, skd_ir_index(def, 0));
    const char* name = NULL;
    if (fe_named(g->symbol.name, "point") && field < SKD_COUNTOF(vertex))
        name = vertex[field];
    if (fe_named(g->symbol.name, "root")) {
        if (FN->stage == SKD_IR_STAGE_COMPUTE && field < SKD_COUNTOF(dispatch))
            name = dispatch[field];
        else if (field < SKD_COUNTOF(camera)) name = camera[field];
    }
    if (!name) FAIL("unsupported FE field");
    OUT(".{}", fe_text(name));
    return true;
}

/* The binding number and launch wrapper stay in the driver. One word
 * type per allocation means a program cannot alias plain and atomic access. */
static void fe_grid_memory(WGSL* w) {
    SKDBool atomic_output = false;
    for skd_slice_enumerate(i, w->base.module->globals) {
        const SKDIRGlobal* g = skd_slice_load(w->base.module->globals, i);
        if (g->storage == SKD_IR_STORAGE_BOUND && w->access[i] == ACCESS_ATOMIC) atomic_output = true;
    }
    if (!w->pass && atomic_output) TEXT("alias feWord = atomic<u32>;\n");
    else if (!w->pass) TEXT("alias feWord = u32;\n");
    for skd_slice_enumerate(i, w->base.module->globals) {
        const SKDIRGlobal* g = skd_slice_load(w->base.module->globals, i);
        if (g->storage != SKD_IR_STORAGE_WORKGROUP) continue;
        const SKDType* elem = skd_type_elem(g->symbol.type);
        OUT("var<workgroup> feTile{}: array<", (SKDUint32)i);
        if (w->access[i] == ACCESS_ATOMIC) TEXT("atomic<u32>");
        else if (elem == &SKD_TYPE_F32) TEXT("f32");
        else if (elem == &SKD_TYPE_I32) TEXT("i32");
        else TEXT("u32");
        OUT(",{}>;\n", skd_type_length(g->symbol.type));
    }
}

static void fe_colors(WGSL* w) {
    SKDUint32 n = (SKDUint32)skd_slice_length(FN->outputs);
    if (n > 1) OUT("FeColors{}", n);
    else TEXT("vec4f");
}

/* A single pair of stages owns its inter-stage values. The driver chooses
 * the regular or pixel-centre entry without interpreting the fields. */
static void type(WGSL* w, const SKDType* t);

static void fe_interpolation(WGSL* w, SKDIRBinding b, SKDBool center) {
    if (b.interpolate == SKD_IR_INTERPOLATE_FLAT) {
        TEXT("@interpolate(flat)");
        return;
    }
    if (b.interpolate == SKD_IR_INTERPOLATE_SMOOTH) TEXT("@interpolate(perspective,");
    else if (b.interpolate == SKD_IR_INTERPOLATE_NO_PERSPECTIVE) TEXT("@interpolate(linear,");
    else FAIL("unknown interpolation");
    if (center || b.sampling == SKD_IR_SAMPLING_CENTER) TEXT("center)");
    else if (b.sampling == SKD_IR_SAMPLING_CENTROID) TEXT("centroid)");
    else if (b.sampling == SKD_IR_SAMPLING_SAMPLE) TEXT("sample)");
    else FAIL("unknown sampling");
}

static void fe_interface(WGSL* w, const SKDIRFunction* vertex, const SKDIRFunction* pixel) {
    const SKDType* ret = skd_type_result(vertex->symbol.type);
    const SKDTypes params = skd_type_params(pixel->symbol.type);
    const SKDLength n = skd_slice_length(vertex->outputs);
    if (!n || ret->kind != SKD_TYPE_KIND_STRUCT || skd_type_length(ret) != n ||
        skd_slice_length(pixel->inputs) != n-1 || skd_slice_length(params) != n-1)
        FAIL("mesh stages need matching varying fields");
    const SKDIRBinding pos = skd_slice_load(vertex->outputs, 0);
    const SKDType* clip = skd_type_member(ret, 0);
    if (pos.kind != SKD_IR_BIND_BUILTIN || pos.number != SKD_IR_BUILTIN_POSITION ||
        pos.flags || clip->kind != SKD_TYPE_KIND_VECTOR || skd_type_lanes(clip) != 4 ||
        skd_type_scalar_part(clip) != &SKD_TYPE_F32)
        FAIL("mesh output must start with a position f32x4");
    for (SKDLength i = 1; i < n; ++i) {
        const SKDIRBinding b = skd_slice_load(vertex->outputs, i);
        const SKDType* t = skd_type_member(ret, i);
        if (b.kind != SKD_IR_BIND_LOCATION || b.flags || !skd_type_is_lane(t))
            FAIL("expected a scalar or vector mesh varying");
        SKDBool found = false;
        for skd_slice_enumerate(j, pixel->inputs) {
            const SKDIRBinding in = skd_slice_load(pixel->inputs, j);
            if (in.number != b.number) continue;
            if (found || in.kind != SKD_IR_BIND_LOCATION || in.flags ||
                in.interpolate != b.interpolate || in.sampling != b.sampling ||
                skd_slice_load(params, j) != t)
                FAIL("mismatched mesh varying at location {}", b.number);
            found = true;
        }
        if (!found) FAIL("missing mesh varying at location {}", b.number);
    }
    for (unsigned center = 0; center < 2; ++center) {
        if (center) TEXT("struct CenterPixel {\n");
        else TEXT("struct Pixel {\n");
        TEXT("@builtin(position) clip:vec4f,\n");
        for (SKDLength i = 1; i < n; ++i) {
            const SKDIRBinding b = skd_slice_load(vertex->outputs, i);
            OUT("@location({}) ", b.number);
            fe_interpolation(w, b, center);
            OUT(" v{}:", b.number);
            type(w, skd_type_member(ret,i));
            TEXT(",\n");
        }
        TEXT("}\n");
    }
}

static void fe_conversions(WGSL* w, const SKDIRFunction* vertex) {
    for (unsigned center = 0; center < 2; ++center) {
        if (center) TEXT("fn feToCenter(p: Pixel) -> CenterPixel { return CenterPixel(p.clip");
        else TEXT("fn feFromCenter(p: CenterPixel) -> Pixel { return Pixel(p.clip");
        for (SKDLength i = 1; i < skd_slice_length(vertex->outputs); ++i) {
            const SKDIRBinding b = skd_slice_load(vertex->outputs,i);
            OUT(",p.v{}", b.number);
        }
        TEXT("); }\n");
    }
}

static void fe_signature(WGSL* w, SKDUint32 contexts) {
    const SKDString name = FN->symbol.name;
    if (FN->stage == SKD_IR_STAGE_COMPUTE && fe_named(name,"grid")) {
        SKDUint32 x = FN->workgroup[0], y = FN->workgroup[1], z = FN->workgroup[2];
        if (!x || !y || !z || z > 64 || x > 256 / y / z)
            FAIL("grid workgroup_size exceeds the portable 256 threads or 64 in Z");
        OUT("const feSize = vec3u({},{},{});\n", x, y, z);
        fe_grid_memory(w);
        TEXT("fn grid(id: vec3u, local: vec3u, index: u32, group: vec3u, groups: vec3u) {\n");
        static const struct { SKDUint32 context; const char *name; } inputs[] = {
            {SKD_IR_CONTEXT_DISPATCHTHREADID, "id"},
            {SKD_IR_CONTEXT_WORKGROUPTHREADID, "local"},
            {SKD_IR_CONTEXT_WORKGROUPTHREADINDEX, "index"},
            {SKD_IR_CONTEXT_WORKGROUPID, "group"},
            {SKD_IR_CONTEXT_WORKGROUPCOUNT, "groups"},
            {SKD_IR_CONTEXT_WORKGROUPSIZE, "feSize"},
        };
        for (size_t i = 0; i < SKD_COUNTOF(inputs); ++i) {
            SKDUint32 k = inputs[i].context;
            if (contexts & (1u << k)) {
                OUT("    let b{} = {};\n", k, fe_text(inputs[i].name));
                contexts &= ~(1u << k);
            }
        }
        if (contexts) FAIL("unsupported grid builtin");
        return;
    }
    if (FN->stage == SKD_IR_STAGE_COMPUTE) {
        SKDBool linear = fe_named(name,"compute");
        if (FN->workgroup[0] != (linear ? 64 : 8) ||
            FN->workgroup[1] != (linear ? 1 : 8) || FN->workgroup[2] != 1)
            FAIL("expected workgroup_size(64) for compute or workgroup_size(8,8) for kernel");
    }
    if (FN->stage == SKD_IR_STAGE_VERTEX && fe_named(name,"meshVertex")) {
        TEXT("fn meshVertex(point: Vertex) -> Pixel {\n");
    } else if (FN->stage == SKD_IR_STAGE_FRAGMENT && fe_named(name,"meshPixel")) {
        const SKDType* ret = skd_type_result(FN->symbol.type);
        SKDLength n = skd_slice_length(FN->outputs);
        if (!n || n > 8 || ret->kind != SKD_TYPE_KIND_STRUCT || skd_type_length(ret) != n)
            FAIL("expected one to eight colour outputs");
        for skd_slice_enumerate(i, FN->outputs) {
            const SKDIRBinding b = skd_slice_load(FN->outputs,i);
            const SKDType* t = skd_type_member(ret,i);
            if (b.kind != SKD_IR_BIND_COLOR || b.number != i ||
                t->kind != SKD_TYPE_KIND_VECTOR || skd_type_lanes(t) != 4 ||
                skd_type_scalar_part(t) != &SKD_TYPE_F32)
                FAIL("mesh colours must be consecutive f32x4 outputs starting at zero");
        }
        TEXT("fn meshPixel(pixel: Pixel) -> ");
        fe_colors(w);
        TEXT(" {\n");
        for skd_slice_enumerate(i, FN->inputs) {
            const SKDIRBinding b = skd_slice_load(FN->inputs,i);
            if (b.kind != SKD_IR_BIND_LOCATION) FAIL("invalid FE varying");
            OUT("    let r{} = pixel.v{};\n", skd_slice_load(FN->args,i), b.number);
        }
        if (contexts & (1u << SKD_IR_CONTEXT_FRAGCOORD)) {
            OUT("    let b{} = pixel.clip;\n", (SKDUint32)SKD_IR_CONTEXT_FRAGCOORD);
            contexts &= ~(1u << SKD_IR_CONTEXT_FRAGCOORD);
        }
    } else if (FN->stage == SKD_IR_STAGE_COMPUTE && fe_named(name,"compute")) {
        TEXT("fn compute(i: u32) {\n");
        OUT("    let b{} = vec3u(i,0,0);\n", (SKDUint32)SKD_IR_CONTEXT_DISPATCHTHREADID);
        contexts &= ~(1u << SKD_IR_CONTEXT_DISPATCHTHREADID);
    } else if (FN->stage == SKD_IR_STAGE_COMPUTE && fe_named(name,"kernel")) {
        TEXT("fn kernel(pixel: vec2u) -> vec4f {\n    var result: vec4f;\n");
        OUT("    let b{} = vec3u(pixel,0);\n", (SKDUint32)SKD_IR_CONTEXT_DISPATCHTHREADID);
        contexts &= ~(1u << SKD_IR_CONTEXT_DISPATCHTHREADID);
    } else FAIL("expected an inlined FE device stage");
    if (contexts) FAIL("unsupported FE builtin");
}
