#ifndef SKD_VERIFY_BOUNDED_COST_H
#define SKD_VERIFY_BOUNDED_COST_H

#include "skd_ir.h"

SKD_EXTERN_C_BEGIN

// Use after verification, instantiation and local SSA promotion, before inlining.
// Zero loop budget selects pure material hooks. Counts are per invocation.
typedef struct SKDCostPolicy {
	SKDUint32 max_loop_iters;
	SKDUint64 max_alu, max_mem, max_tex, max_stack;
	SKDUint32 max_workgroup_bytes;
	SKDBool allow_image_store;
} SKDCostPolicy;

// Upper bound including the final failed test. Used by the FE structured writer.
SKD_API SKDUint64 skd_loop_visits(const SKDIRFunction*, const SKDIRBlock*, SKDContext*);
SKD_API SKDStatus skd_verify_bounded_cost(const SKDIRModule* module,
                                         const SKDCostPolicy* policy, SKDContext* ctx);
SKD_EXTERN_C_END
#endif
