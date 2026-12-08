import Lean

/-!
# Compile-Time Lean 4 Kernel Reflection → Idiomatic TypeScript

Reflects directly on Lean 4 `InductiveVal` and `StructureInfo` in the kernel
`Environment` during elaboration and splices zero-runtime, strongly-typed
TypeScript declarations (`export type` / `export interface`) as `String` literals.

No Lean IR, no JS runtime shim, and no `libLean` runtime linking required.
-/

namespace HarrhyFormal.Codegen.ReflectTs

open Lean Elab Term

private partial def exprToTsType (typeMap : List (Name × String)) (e : Expr) : MetaM String := do
  let e ← Meta.whnf e
  match e with
  | .const name _ =>
    if let some mapped := typeMap.lookup name then
      return mapped
    match name with
    | ``String => return "string"
    | ``Bool => return "boolean"
    | ``Nat | ``Int | ``Float => return "number"
    | _ => return name.getString!
  | .app fn arg =>
    let fn ← Meta.whnf fn
    match fn with
    | .const ``Option _ => return s!"{← exprToTsType typeMap arg} | null"
    | .const ``List _ | .const ``Array _ => return s!"readonly ({← exprToTsType typeMap arg})[]"
    | _ => return "unknown"
  | _ => return "unknown"

/-- Reflect a nullary Lean `inductive` enum into `export type <TsName> = "a" | "b" | ...;`. -/
elab "reflectInductiveTs% " id:ident tsName:str : term => do
  let env ← getEnv
  let name ← resolveGlobalConstNoOverload id
  let some (.inductInfo ind) := env.find? name
    | throwError "reflectInductiveTs%: '{name}' is not an inductive type"
  let ctors := ind.ctors.map fun c => s!"\"{c.getString!}\""
  let out := s!"export type {tsName.getString} = {String.intercalate " | " ctors};"
  return mkStrLit out

/-- Reflect a Lean `structure` into `export interface <TsName> { ... }` using kernel field types.
    `skip [...]` omits internal fields; `map [...]` renames referenced Lean types to TS names. -/
syntax "reflectStructureTs% " ident str " skip " "[" str,* "]" " map " "[" (ident " => " str),* "]" : term

elab_rules : term
  | `(reflectStructureTs% $id:ident $tsName:str skip [$skips:str,*] map [$[$mapKeys:ident => $mapVals:str],*]) => do
    let env ← getEnv
    let name ← resolveGlobalConstNoOverload id
    if !isStructure env name then
      throwError "reflectStructureTs%: '{name}' is not a structure"
    let skipNames : List String := skips.getElems.toList.map (·.getString)
    let mut typeMap : List (Name × String) := []
    for (k, v) in mapKeys.toList.zip mapVals.toList do
      let leanName ← resolveGlobalConstNoOverload k
      typeMap := (leanName, v.getString) :: typeMap
    let fields := getStructureFieldsFlattened env name (includeSubobjectFields := false)
    let mut lines : List String := []
    for field in fields do
      let fieldStr := field.getString!
      if skipNames.contains fieldStr then
        continue
      let some info := getFieldInfo? env name field
        | throwError "reflectStructureTs%: missing field info for '{field}' on '{name}'"
      let some decl := env.find? info.projFn
        | throwError "reflectStructureTs%: missing projection '{info.projFn}'"
      let tsTy ← Meta.forallTelescopeReducing decl.type fun _ body =>
        exprToTsType typeMap body
      lines := lines ++ [s!"  {fieldStr}: {tsTy};"]
    let out := s!"export interface {tsName.getString} \{\n{String.intercalate "\n" lines}\n}"
    return mkStrLit out

end HarrhyFormal.Codegen.ReflectTs
