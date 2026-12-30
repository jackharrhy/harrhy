#include "skd_verify_bounded_cost.h"
#include "skd_context.h"

typedef struct Cost {
	SKDUint64 alu, mem, tex, stack;
} Cost;

typedef struct Budget {
	const SKDIRModule* module;
	const SKDCostPolicy* policy;
	SKDContext* ctx;
	Cost* costs;
} Budget;

#define REJECT(b, ...) skd_fail((b)->ctx, SKD_STATUS_INVALID, "cost policy: " __VA_ARGS__)

static SKDUint64 add(SKDUint64 x, SKDUint64 y) {
	return ~0ull - x < y ? ~0ull : x + y;
}

static SKDUint64 mul(SKDUint64 x, SKDUint64 y) {
	return y && x > ~0ull / y ? ~0ull : x * y;
}

// Charge both arms, every call site (even calls to the same callee), and the
// final failed loop test. Only simultaneous frames contribute to peak stack.
static void charge(Cost* sum, Cost child, SKDUint64 times) {
	sum->alu = add(sum->alu, mul(child.alu, times));
	sum->mem = add(sum->mem, mul(child.mem, times));
	sum->tex = add(sum->tex, mul(child.tex, times));
	sum->stack = SKD_MAX(sum->stack, child.stack);
}

static SKDBool is_value(const SKDIRInst* inst, SKDLength pos, SKDIRValue value) {
	return !skd_ir_is_literal_at(inst, pos) && skd_ir_index(inst, pos) == value;
}

static SKDBool constant(const SKDIRInst* inst, SKDLength i, SKDBool sign, SKDSint64* out) {
	if (!skd_ir_is_literal_at(inst, i)) {
		return false;
	}
	const SKDUint32 word = skd_ir_index(inst, i);
	*out = sign ? (SKDSint64)(SKDSint32)word : (SKDSint64)word;
	return true;
}

static SKDBool bound(const SKDIRFunction* fn, const SKDIRInst* cmp, SKDBool sign,
                     SKDSint64* limit)
{
	if (constant(cmp, 2, sign, limit)) {
		return true;
	}
	const SKDIRInst* const min = skd_ir_operand_def(fn, cmp, 2);
	return min && skd_ir_opcode(min) == (sign ? SKD_IR_IMIN : SKD_IR_UMIN)
	    && (constant(min, 0, sign, limit) || constant(min, 1, sign, limit));
}

// Require a dominating strict test, a header PHI of THIS loop and exactly
// one back edge. An outer induction variable cannot certify an inner loop.
static SKDUint64 trips(Budget* b, const SKDIRFunction* fn, const SKDIRBlock* body) {
	if (!body->continues) {
		return 1; // Synthetic single-pass region, e.g. an inlined early return.
	}
	if (!b->policy->max_loop_iters) {
		REJECT(b, "material loops forbidden");
	}
	const SKDLength heads = skd_ir_count_phis(body, 0);
	const SKDIRInst* test = SKD_NULLPTR;
	for (SKDLength i = heads; i < skd_slice_length(body->insts); i++) {
		const SKDIRInst* const inst = skd_slice_load(body->insts, i).inst;
		if (skd_ir_effect(inst) != SKD_IR_EFFECT_PURE) {
			test = inst;
			break;
		}
	}
	if (body->continues != 1 || !test || skd_ir_opcode(test) != SKD_IR_IF) {
		REJECT(b, "unbounded loop header");
	}
	const SKDIRBlock* const leave = skd_ir_block(fn, test, 1);
	const SKDIRInst* const cmp = skd_ir_operand_def(fn, test, 0);
	if (skd_slice_length(leave->insts) != 1 || skd_ir_opcode(skd_ir_block_tail(leave)) != SKD_IR_BREAK
	 || !cmp || (skd_ir_opcode(cmp) != SKD_IR_ULT && skd_ir_opcode(cmp) != SKD_IR_ILT)) {
		REJECT(b, "unbounded loop test");
	}
	const SKDBool sign = skd_ir_opcode(cmp) == SKD_IR_ILT;
	const SKDIRInst* phi = SKD_NULLPTR;
	for (SKDLength i = 0; i < heads; i++) {
		const SKDIRInst* const head = skd_slice_load(body->insts, i).inst;
		if (is_value(cmp, 1, skd_ir_result(head))) {
			phi = head;
		}
	}
	SKDSint64 first = 0, limit = 0, step = 0;
	if (!phi || skd_ir_value_type(fn, skd_ir_result(phi)) != (sign ? &SKD_TYPE_I32 : &SKD_TYPE_U32)
	 || !constant(phi, 0, sign, &first) || !bound(fn, cmp, sign, &limit)) {
		REJECT(b, "unbounded induction or limit");
	}
	const SKDIRInst* const next = skd_ir_operand_def(fn, phi, 1);
	if (!next || skd_ir_opcode(next) != SKD_IR_IADD || !is_value(next, 0, skd_ir_result(phi))
	 || !constant(next, 1, sign, &step) || step <= 0) {
		REJECT(b, "unbounded step");
	}
	// All inputs are 32-bit. The last increment can overshoot by step - 1.
	const SKDSint64 count = limit <= first ? 0 : (limit - first + step - 1) / step;
	if (first + count * step > (sign ? 2147483647ll : 4294967295ll)) {
		REJECT(b, "induction wrap");
	}
	if (count > b->policy->max_loop_iters) {
		REJECT(b, "loop trip budget exceeded");
	}
	return (SKDUint64)count + 1;
}

SKDUint64 skd_loop_visits(const SKDIRFunction* fn, const SKDIRBlock* body, SKDContext* ctx) {
    const SKDCostPolicy policy = { .max_loop_iters = ~0u };
    Budget b = { .policy = &policy, .ctx = ctx };
    return trips(&b, fn, body);
}

static Cost block_cost(Budget* b, const SKDIRFunction* fn, const SKDIRBlock* block) {
	Cost sum = {0};
	const SKDBool pure = !b->policy->max_loop_iters;
	for (; block; block = skd_ir_next(fn, block)) {
		for skd_slice_each(const SKDIRSlot, slot, block->insts) {
			const SKDIRInst* const inst = slot->inst;
			const SKDIROpcode op = skd_ir_opcode(inst);
			sum.alu = add(sum.alu, 1);
			switch (op) {
			case SKD_IR_CALL:
				charge(&sum, b->costs[skd_ir_index(inst, 0)], 1);
				break;
			case SKD_IR_IF:
				charge(&sum, block_cost(b, fn, skd_ir_block(fn, inst, 0)), 1);
				charge(&sum, block_cost(b, fn, skd_ir_block(fn, inst, 1)), 1);
				break;
			case SKD_IR_LOOP: {
				const SKDIRBlock* const body = skd_ir_block(fn, inst, 0);
				const SKDUint64 count = trips(b, fn, body);
				charge(&sum, block_cost(b, fn, body), count);
				break;
			}
			case SKD_IR_YIELD: case SKD_IR_BR: case SKD_IR_BREAK:
			case SKD_IR_CONTINUE: case SKD_IR_RETURN:
				break;
			case SKD_IR_KILL:
				if (pure || fn->stage != SKD_IR_STAGE_FRAGMENT) {
					REJECT(b, "kill forbidden");
				}
				break;
			case SKD_IR_IMGSTORE:
				if (pure || !b->policy->allow_image_store || fn->stage != SKD_IR_STAGE_COMPUTE)
					REJECT(b, "image write forbidden");
				sum.tex = add(sum.tex, 1);
				break;
			case SKD_IR_STORE: {
				const SKDType* const ref = skd_ir_value_type(fn, skd_ir_index(inst, 0));
				if (pure || (skd_type_is_shared(ref) && fn->stage != SKD_IR_STAGE_COMPUTE)) {
					REJECT(b, "write forbidden");
				}
				sum.mem = add(sum.mem, 1);
				break;
			}
			case SKD_IR_LOAD:
				sum.mem = add(sum.mem, 1);
				break;
			case SKD_IR_LAYER: {
				/* Selecting a plane of one bound texture only supplies a coordinate.
				 * The load or sample itself is charged below. */
				const SKDIRInst* base = skd_ir_operand_def(fn, inst, 0);
				const SKDType* image = skd_ir_value_type(fn, skd_ir_index(inst, 0));
				SKDBool bound = base ? skd_ir_opcode(base) == SKD_IR_GLOBAL : fn->stage == SKD_IR_STAGE_NONE;
				if (pure || !bound || !skd_type_is_texture(image) || !skd_type_is_layered(image))
					REJECT(b, "expected a bound layered texture");
				break;
			}
			case SKD_IR_SLOT: case SKD_IR_NURI:
				REJECT(b, "heap or bindless access");
				break;
			default:
				if (b->policy->max_workgroup_bytes && fn->stage == SKD_IR_STAGE_COMPUTE
				 && (op == SKD_IR_BARRIER || skd_ir_is_atomic(op))) {
					sum.mem = add(sum.mem, 1);
					break;
				}
				if ((skd_ir_effect(inst) & SKD_IR_EFFECT_IMPURE) || skd_ir_is_atomic(op)
				 || (pure && (skd_ir_effect(inst) || op == SKD_IR_INPUT))) {
					REJECT(b, "forbidden operation '{}'", SKD_IR_OPCODES[op].name);
				}
				if (op == SKD_IR_IMGLOAD || (op >= SKD_IR_SAMPLE && op <= SKD_IR_QUERYSAMPLES)) {
					if (pure) {
						REJECT(b, "texture access");
					}
					sum.tex = add(sum.tex, 1);
				}
			}
		}
	}
	return sum;
}

typedef struct Frame {
	SKDUint32 id;
	SKDLength block, index;
} Frame;

// Iterative postorder keeps native stack usage independent of call depth.
static void verify(SKDStack* stack, void* data) {
	Budget* const b = data;
	const SKDCostPolicy* const p = b->policy;
	const SKDIRFunctions functions = b->module->functions;
	const SKDLength count = skd_slice_length(functions);
	b->costs = skd_alloca_array(stack, Cost, count);
	Frame* const path = skd_alloca_array(stack, Frame, count);
	SKDUint8* const state = SKD_ALLOC_ARRAY(b->ctx, &stack->arena->allocator, SKDUint8, count, true);
	SKDUint64 shared = 0;
	for skd_slice_each(SKDIRGlobal* const, elem, b->module->globals) {
		const SKDIRGlobal* const g = *elem;
		if (g->storage == SKD_IR_STORAGE_WORKGROUP) {
			const SKDType* const t = g->symbol.type;
			if (!p->max_workgroup_bytes) REJECT(b, "workgroup global");
			if (t->kind != SKD_TYPE_KIND_ARRAY || !skd_type_length(t)
			 || (skd_type_elem(t) != &SKD_TYPE_U32 && skd_type_elem(t) != &SKD_TYPE_I32
			  && skd_type_elem(t) != &SKD_TYPE_F32)) REJECT(b, "expected a fixed workgroup word array");
			shared = add(shared, SKD_ALIGN(4 * (SKDUint64)skd_type_length(t), 16));
			if (shared > p->max_workgroup_bytes) REJECT(b, "workgroup byte budget exceeded");
		}
		if (g->storage != SKD_IR_STORAGE_BOUND) continue;
		const SKDIRBind kind = (SKDIRBind)g->binding.kind;
		if (!p->max_loop_iters || kind == SKD_IR_BIND_HEAP || (kind == SKD_IR_BIND_IMAGE && !p->allow_image_store)
		 || (skd_ir_bind_is_buffer(kind) && skd_type_has_handles(g->symbol.type))) {
			REJECT(b, "forbidden bound global or heap");
		}
	}
	for (SKDUint32 root = 0; root < count; root++) {
		if (state[root]) continue;
		SKDLength depth = 1;
		path[0] = (Frame){root, 0, 0};
		while (depth) {
			Frame* const f = &path[depth - 1];
			const SKDIRFunction* const fn = skd_slice_load(functions, f->id);
			state[f->id] = 1;
			if (f->block < skd_slice_length(fn->blocks)) {
				const SKDIRInsts insts = skd_slice_load(fn->blocks, f->block)->insts;
				if (f->index == skd_slice_length(insts)) {
					f->block++;
					f->index = 0;
					continue;
				}
				const SKDIRInst* const inst = skd_slice_load(insts, f->index).inst;
				f->index++;
				if (skd_ir_opcode(inst) == SKD_IR_CALL) {
					const SKDUint32 child = skd_ir_index(inst, 0);
					if (state[child] == 1 || !skd_ir_body(skd_slice_load(functions, child))) {
						REJECT(b, "cycle or unresolved call");
					}
					if (!state[child]) path[depth++] = (Frame){child, 0, 0};
				}
				continue;
			}
			Cost c = block_cost(b, fn, skd_ir_body(fn));
			c.stack = add(c.stack, 16);
			for skd_slice_each(const SKDIRValueInfo, v, fn->values) {
				if (v->type) {
					c.stack = add(c.stack, SKD_ALIGN((SKDUint64)v->type->size, 16));
					if (v->def && skd_ir_opcode(v->def) == SKD_IR_ALLOCA) {
						c.stack = add(c.stack, skd_type_nonref(v->type)->size);
					}
				}
			}
			if (c.alu > p->max_alu || c.alu == ~0ull)
				REJECT(b, "arithmetic budget exceeded in '{}': {} operations, limit {}", fn->symbol.name, c.alu, p->max_alu);
			if (c.mem > p->max_mem || c.mem == ~0ull)
				REJECT(b, "memory budget exceeded in '{}': {} accesses, limit {}", fn->symbol.name, c.mem, p->max_mem);
			if (c.tex > p->max_tex || c.tex == ~0ull)
				REJECT(b, "texture budget exceeded in '{}': {} accesses, limit {}", fn->symbol.name, c.tex, p->max_tex);
			if (c.stack > p->max_stack || c.stack == ~0ull)
				REJECT(b, "stack budget exceeded in '{}': {} bytes, limit {}", fn->symbol.name, c.stack, p->max_stack);
			b->costs[f->id] = c;
			state[f->id] = 2;
			depth--;
		}
	}
}

SKDStatus skd_verify_bounded_cost(const SKDIRModule* module, const SKDCostPolicy* policy,
                                  SKDContext* ctx)
{
	Budget budget = {module, policy, ctx, SKD_NULLPTR};
	return skd_context_execute(ctx, verify, &budget);
}
