/-!
# Generic Mini-Zanzibar (ReBAC) Evaluator in Lean 4

Total, cycle-safe Zanzibar rewrite evaluator shared by every app in `harrhy`
(Orbit, TeaCMS, Hub plugins, Harbour, etc.).
-/

namespace HarrhyFormal.Zanzibar

structure Tuple where
  objType : String
  objId : String
  rel : String
  subjType : String
  subjId : String
  subjRel : Option String := none
  deriving DecidableEq, Repr, BEq

inductive Rewrite where
  | none
  | direct
  | computed (rel : String)
  | tupleToUserset (tuplesetRel : String) (computedRel : String)
  | union (left right : Rewrite)
  deriving Repr, BEq

def Rewrite.anyOf : List Rewrite → Rewrite
  | [] => .none
  | [r] => r
  | r :: rs => .union r (Rewrite.anyOf rs)

abbrev Model := String → String → Option Rewrite

def evalRewrite (tuples : List Tuple)
    (rec : String → String → String → Bool)
    (objType objId rel subjType subjId : String) : Rewrite → Bool
  | .none => false
  | .direct =>
    tuples.any fun t =>
      if t.objType == objType && t.objId == objId && t.rel == rel then
        match t.subjRel with
        | none => t.subjType == subjType && t.subjId == subjId
        | some sRel => rec t.subjType t.subjId sRel
      else
        false
  | .computed targetRel =>
    rec objType objId targetRel
  | .tupleToUserset tuplesetRel computedRel =>
    tuples.any fun t =>
      if t.objType == objType && t.objId == objId && t.rel == tuplesetRel && t.subjRel.isNone then
        rec t.subjType t.subjId computedRel
      else
        false
  | .union left right =>
    evalRewrite tuples rec objType objId rel subjType subjId left ||
    evalRewrite tuples rec objType objId rel subjType subjId right

def checkAux (model : Model) (tuples : List Tuple) :
    Nat → List (String × String × String) → String → String → String → String → String → Bool
  | 0, _, _, _, _, _, _ => false
  | fuel + 1, visited, objType, objId, rel, subjType, subjId =>
    let key := (objType, objId, rel)
    if visited.contains key then
      false
    else
      match model objType rel with
      | none => false
      | some rw =>
        let nextVisited := key :: visited
        evalRewrite tuples
          (fun oType oId r => checkAux model tuples fuel nextVisited oType oId r subjType subjId)
          objType objId rel subjType subjId rw

def check (model : Model) (tuples : List Tuple)
    (objType objId rel subjType subjId : String) : Bool :=
  checkAux model tuples (tuples.length + 12) [] objType objId rel subjType subjId

end HarrhyFormal.Zanzibar
