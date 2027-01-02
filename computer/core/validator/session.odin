// One stable address space per native host session. Only commit the pages the
// shared FE validator actually uses. All scene addresses remain u32 offsets.
package validator
import "rules"
import "core:fmt"
import vm "core:mem/virtual"

State :: struct { reservation: []byte }
PAGE :: 65536

open :: proc(v: ^State) -> bool {
    mem, err := vm.reserve(65535 * PAGE)
    if err != nil { return false }
    v.reservation = mem
    pages :: (size_of(rules.Inventory)+PAGE-1)/PAGE
    if vm.commit(raw_data(mem),pages*PAGE) != nil {
        close(v)
        return false
    }
    rules.initialize(cast(^rules.Inventory)raw_data(mem),pages)
    return true
}

close :: proc(v: ^State) {
    if len(v.reservation) != 0 {
        vm.release(raw_data(v.reservation), uint(len(v.reservation)))
        v^ = {}
    }
}

view :: proc(v: State) -> []byte {
    return v.reservation[:int((cast(^rules.Inventory)raw_data(v.reservation)).pages) * PAGE]
}

validate :: proc(v: State, bytes: u32) -> (u32, string) {
    lease := cast(^rules.Inventory)raw_data(v.reservation)
    count := rules.tx_prepare(lease,bytes)
    if count < 0 { return 0, fmt.aprintf("tx_prepare rejected %d bytes (status %d, limit %d, requested %d, available %d)",bytes,count,lease.limit_kind,lease.limit_need,lease.limit_cap) }
    if rules.tx_commit(lease) != count { return 0, "tx_commit" }
    return u32(count), ""
}
