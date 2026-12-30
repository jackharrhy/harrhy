// Subset of WasmEdge 0.18.0 for the runtime qualification tests.
package edge

Library :: "system:wasmedge.lib" when ODIN_OS == .Windows else "system:wasmedge"
foreign import lib {Library}

Mode :: enum i32 { Interpreter, JIT, AOT, Lazy_JIT }
EXCEPTIONS :: 14
Result :: struct {code: u32}
Name :: struct {size: u32, data: [^]byte}
Kind :: [8]byte
// The MSVC header spells uint128_t as two u64s. The resulting stride
// matters when WasmEdge passes an array of arguments to a host callback.
Payload :: [2]u64 when ODIN_OS == .Windows else u128
Value :: struct {bits: Payload, kind: Kind}
when ODIN_OS == .Windows {
	#assert(size_of(Value) == 24 && align_of(Value) == 8)
} else {
	#assert(size_of(Value) == 32 && align_of(Value) == 16)
}
Callback :: #type proc "c"(data,frame: rawptr, args,results: [^]Value) -> Result

@(default_calling_convention="c", link_prefix="WasmEdge_")
foreign lib {
	VersionGet :: proc() -> cstring ---
	LogOff :: proc() ---
	ResultGetMessage :: proc(result: Result) -> cstring ---
	ConfigureCreate :: proc() -> rawptr ---
	ConfigureDelete :: proc(config: rawptr) ---
	ConfigureAddProposal :: proc(config: rawptr, proposal: i32) ---
	ConfigureSetRunMode :: proc(config: rawptr, mode: Mode) ---
	ConfigureSetMaxMemoryPage :: proc(config: rawptr, pages: u64) ---
	ConfigureCompilerSetGenericBinary :: proc(config: rawptr, enabled: bool) ---
	ConfigureCompilerSetOutputFormat :: proc(config: rawptr, format: i32) ---
	CompilerCreate :: proc(config: rawptr) -> rawptr ---
	CompilerCompileFromBytes :: proc(compiler: rawptr, bytes: Name, path: cstring) -> Result ---
	CompilerDelete :: proc(compiler: rawptr) ---
	ConfigureCompilerSetInterruptible :: proc(config: rawptr, enabled: bool) ---
	ConfigureCompilerSetOptimizationLevel :: proc(config: rawptr, level: i32) ---
	ConfigureCompilerGetOptimizationLevel :: proc(config: rawptr) -> i32 ---
	ConfigureStatisticsSetCostMeasuring :: proc(config: rawptr, enabled: bool) ---
	ConfigureStatisticsSetInstructionCounting :: proc(config: rawptr, enabled: bool) ---
	VMCreate :: proc(config, store: rawptr) -> rawptr ---
	VMDelete :: proc(vm: rawptr) ---
	VMRegisterModuleFromImport :: proc(vm, imports: rawptr) -> Result ---
	VMLoadWasmFromBytes :: proc(vm: rawptr, bytes: Name) -> Result ---
	VMGetLoaderContext :: proc(vm: rawptr) -> rawptr ---
	LoaderParseFromBytes :: proc(loader: rawptr, module: ^rawptr, bytes: Name) -> Result ---
	VMLoadWasmFromASTModule :: proc(vm, module: rawptr) -> Result ---
	ASTModuleDelete :: proc(module: rawptr) ---
	VMValidate :: proc(vm: rawptr) -> Result ---
	VMInstantiate :: proc(vm: rawptr) -> Result ---
	VMGetActiveModule :: proc(vm: rawptr) -> rawptr ---
	VMGetStatisticsContext :: proc(vm: rawptr) -> rawptr ---
	VMGetFunctionType :: proc(vm: rawptr, name: Name) -> rawptr ---
	VMExecute :: proc(vm: rawptr, name: Name, args: [^]Value, count: u32, out: ^Value, n: u32) -> Result ---
	VMAsyncExecute :: proc(vm: rawptr, name: Name, args: [^]Value, count: u32) -> rawptr ---
	AsyncWaitFor :: proc(job: rawptr, milliseconds: u64) -> bool ---
	AsyncCancel :: proc(job: rawptr) ---
	AsyncGet :: proc(job: rawptr, out: ^Value, count: u32) -> Result ---
	AsyncDelete :: proc(job: rawptr) ---
	StatisticsGetTotalCost :: proc(stats: rawptr) -> u64 ---
	StatisticsGetInstrCount :: proc(stats: rawptr) -> u64 ---
	StatisticsSetCostLimit :: proc(stats: rawptr, limit: u64) ---
	StatisticsClear :: proc(stats: rawptr) ---
	ModuleInstanceCreate :: proc(name: Name) -> rawptr ---
	ModuleInstanceDelete :: proc(module: rawptr) ---
	ModuleInstanceFindMemory :: proc(module: rawptr, name: Name) -> rawptr ---
	ModuleInstanceAddFunction :: proc(module: rawptr, name: Name, function: rawptr) -> Result ---
	FunctionTypeCreate :: proc(args: [^]Kind, n: u32, out: ^Kind, count: u32) -> rawptr ---
	FunctionTypeDelete :: proc(signature: rawptr) ---
	FunctionInstanceCreate :: proc(signature: rawptr, callback: Callback, data: rawptr, cost: u64) -> rawptr ---
	FunctionInstanceDelete :: proc(instance: rawptr) ---
	CallingFrameGetMemoryInstance :: proc(frame: rawptr, index: u32) -> rawptr ---
	MemoryInstanceGetPointer :: proc(memory: rawptr, offset, length: u64) -> [^]byte ---
	MemoryInstanceGetPageSize :: proc(memory: rawptr) -> u64 ---
	MemoryInstanceGrowPage :: proc(memory: rawptr, pages: u64) -> Result ---
	ValTypeGenI32 :: proc() -> Kind ---
	ValTypeIsI32 :: proc(kind: Kind) -> bool ---
	ValueGenI32 :: proc(value: i32) -> Value ---
	ValueGenF32 :: proc(value: f32) -> Value ---
	ValueGetI32 :: proc(value: Value) -> i32 ---
}
