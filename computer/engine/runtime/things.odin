// One reusable slot per live thing. The room, roster and mesh batches
// keep ordered IDs. Never hold a pointer across allocation or room change.
package simulation

import cfg "direct:cart/config"

Game_Thing :: cfg.Game_Thing

Thing_Id :: struct { slot, generation: u32 }
Slot_Value :: union($Payload: typeid) { Actor, Part, Payload }
Thing_Value :: Slot_Value(Game_Thing)
Thing :: struct {
    generation, next: u32,
    value: Thing_Value,
}
Things :: struct {
    slots: []Thing,
    free, available: u32,
}
things: Things
thing_generation: u32

// Revisions and launches reserve before committing. Only grow the shared
// table when recycled slots cannot satisfy the whole operation.
reserve_things :: proc(extra: u32) -> bool {
    if extra <= things.available { return true }
    old := things.slots
    count := u64(max(len(old),1))+u64(extra-things.available)
    if count > 0x7fffffff/size_of(Thing) { return false }
    if !room_reserve(&things.slots,u32(count),0x7fffffff/size_of(Thing)) { return false }
    copy(things.slots,old)
    things.slots[0] = {}
    for i := len(things.slots)-1; i >= max(len(old),1); i -= 1 {
        things.slots[i] = {next=things.free}
        things.free = u32(i)
        things.available += 1
    }
    return true
}

new_thing :: proc(value: Thing_Value) -> Thing_Id {
    if !reserve_things(1) { return {} }
    id := things.free
    t := &things.slots[id]
    things.free = t.next
    things.available -= 1
    thing_generation += 1
    if thing_generation == 0 { thing_generation = 1 }
    t^ = {generation=thing_generation,value=value}
    return {id,thing_generation}
}

thing :: proc(id: Thing_Id) -> ^Thing {
    if id.generation == 0 || id.slot >= u32(len(things.slots)) { return nil }
    t := &things.slots[id.slot]
    return t.generation == id.generation ? t : nil
}

release_thing :: proc(id: Thing_Id) {
    if t := thing(id); t != nil {
        t^ = {next=things.free}
        things.free = id.slot
        things.available += 1
    }
}

actor_at :: proc(id: Thing_Id) -> ^Actor {
    if t := thing(id); t != nil {
        switch &v in t.value {
        case Actor: return &v
        case Part, Game_Thing:
        }
    }
    return nil
}

part_at :: proc(id: Thing_Id) -> ^Part {
    if t := thing(id); t != nil {
        switch &v in t.value {
        case Part: return &v
        case Actor, Game_Thing:
        }
    }
    return nil
}

// Lists are indexes into things. Their order belongs to the caller.
grow_index :: proc(ids: ^[]$T, count: u32) -> bool {
    old := ids^
    if count <= u32(len(old)) { return true }
    if !room_reserve(ids,count,0x7fffffff/size_of(T)) { return false }
    copy(ids^,old)
    return true
}
