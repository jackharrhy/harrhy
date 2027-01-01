#+build !freestanding
package guest

import le "core:encoding/endian"
import r "../resource"
import "core:testing"
import "core:mem"

@(test)
versioned_reads :: proc(t: ^testing.T) {
    ns: r.Namespace
    defer r.destroy(&ns)
    source, status := r.publish(&ns, 1, "doc", {.Read, .Write, .Observe, .Delegate}, {})
    testing.expect_value(t, status, .Ok)
    owner, _ := r.open(&ns, 1, "doc", {.Read, .Write, .Observe, .Delegate})
    _, bound := r.bind(&ns, owner, 2, "doc", {.Read, .Observe})
    testing.expect_value(t, bound, .Ok)
    p := Port{shared = &ns, scope = 2}
    defer destroy(&p)
    open := [23]byte{0=1, 12=5, 20='d', 21='o', 22='c'}
    read, other, observe: [20]byte
    read[0], other[0], observe[0] = 9, 9, 9
    testing.expect_value(t, dispatch(&p, open[:], read[4:12]), 8)
    testing.expect_value(t, dispatch(&p, open[:], other[4:12]), 8)
    open[12] = 4
    testing.expect_value(t, dispatch(&p, open[:], observe[4:12]), 8)
    out: [32]byte
    testing.expect_value(t, dispatch(&p, read[:], out[:16]), 16)
    testing.expect(t, out[0] == 1 && out[8] == 0)
    testing.expect_value(t, r.write(&ns, owner, transmute([]byte)string("ABC"), 1), .Ok)
    out[0],out[16] = 99,77
    for n in ([]int{1,15,16}) {
        testing.expect_value(t, dispatch(&p, read[:], out[:n]), -39)
        testing.expect(t, out[0] == 99 && out[16] == 77)
    }
    testing.expect_value(t, dispatch(&p, observe[:], out[:]), -35)
    read[12] = 4
    testing.expect_value(t, dispatch(&p, read[:], out[:]), -33)
    testing.expect(t, out[0] == 99 && out[16] == 77)
    read[12] = 0
    testing.expect_value(t, dispatch(&p, read[:], out[:18]), 18)
    first, _ := le.get_u64(out[:], .Little)
    testing.expect(t, first == 2 && out[8] == 3 && string(out[16:18]) == "AB")
    testing.expect_value(t, r.write(&ns, owner, transmute([]byte)string("DEF"), first), .Ok)
    testing.expect_value(t, r.write(&ns, owner, transmute([]byte)string("ABC"), first + 1), .Ok)
    read[12] = 2
    testing.expect_value(t, dispatch(&p, read[:], out[:]), 17)
    last, _ := le.get_u64(out[:], .Little)
    testing.expect(t, last == 4 && last != first && out[16] == 'C')
    testing.expect_value(t, r.write(&ns, owner, transmute([]byte)string("old"), first), .Conflict)
    read[12] = 3
    testing.expect_value(t, dispatch(&p, read[:], out[:16]), 16)
    testing.expect_value(t, dispatch(&p, other[:], out[:]), 19)
    testing.expect(t, string(out[16:19]) == "ABC")
    for req in ([3][20]byte{read, other, observe}) {
        changed := req
        changed[0] = 5
        testing.expect_value(t, dispatch(&p, changed[:], out[:]), 1)
        testing.expect_value(t, dispatch(&p, changed[:], out[:]), 0)
    }
    testing.expect(t, r.revoke(&ns, source))
    out[0] = 99
    testing.expect_value(t, dispatch(&p, other[:], out[:]), -36)
    testing.expect(t, out[0] == 99)
}

@(test)
atomic_fragments :: proc(t: ^testing.T) {
    ns: r.Namespace
    defer r.destroy(&ns)
    rights := r.Rights{.Read, .Write, .Observe, .Delegate}
    _, published := r.publish(&ns, 1, "doc", rights, {})
    testing.expect_value(t, published, .Ok)
    owner, _ := r.open(&ns, 1, "doc", rights)
    parent, _ := r.bind(&ns, owner, 2, "doc", rights)
    grant, _ := r.open(&ns, 2, "doc", rights)
    _, bound := r.bind(&ns, grant, 3, "doc", {.Read, .Write})
    testing.expect_value(t, bound, .Ok)
    port := Port{shared = &ns, scope = 3}
    defer destroy(&port)
    open := [23]byte{0=1, 12=2, 20='d', 21='o', 22='c'}
    first := [1024]byte{0=10, 12=1, 28='A'}
    le.put_u32(first[24:], .Little, 1005)
    testing.expect_value(t, dispatch(&port, open[:], first[4:12]), 8)
    last := first
    le.put_u32(last[20:], .Little, 996)
    last[36] = 'Z'
    tail := last[:37]
    out: [1]byte
    {
        old := context.allocator
        context.allocator = mem.nil_allocator()
        rc := dispatch(&port, first[:], out[:])
        context.allocator = old
        testing.expect_value(t, rc, -39)
    }
    testing.expect_value(t, dispatch(&port, first[:], out[:]), 0)
    finish(&port)
    testing.expect_value(t, dispatch(&port, tail, out[:]), -33)
    testing.expect_value(t, dispatch(&port, first[:], out[:]), 0)
    testing.expect_value(t, dispatch(&port, tail[:36], out[:]), -33)
    testing.expect_value(t, dispatch(&port, tail, out[:]), -33)
    testing.expect_value(t, dispatch(&port, first[:], out[:]), 0)
    duplicate := last
    testing.expect_value(t, dispatch(&port, open[:], duplicate[4:12]), 8)
    testing.expect_value(t, dispatch(&port, first[:], out[:]), 0)
    testing.expect_value(t, dispatch(&port, duplicate[:37], out[:]), -33)
    testing.expect_value(t, dispatch(&port, first[:], out[:]), 0)
    testing.expect_value(t, r.document_size(&ns, owner), 0)
    seen, _ := r.changed(&ns, &owner)
    testing.expect(t, !seen)
    testing.expect_value(t, dispatch(&port, tail, out[:]), 0)
    testing.expect(t, port.pending.handle == {})
    bytes: [1005]byte
    n, revision, _, status := r.read_version(&ns, owner, bytes[:], 0)
    testing.expect(t, status == .Ok && revision == 2 && n == 1005 && bytes[0] == 'A' && bytes[1004] == 'Z')
    first[12], last[12] = 2, 2
    testing.expect_value(t, dispatch(&port, first[:], out[:]), 0)
    testing.expect_value(t, r.write(&ns, owner, []byte{'B'}, 2), .Ok)
    testing.expect_value(t, r.write(&ns, owner, bytes[:], 3), .Ok)
    testing.expect_value(t, dispatch(&port, tail, out[:]), -37)
    testing.expect(t, port.pending.data == nil)
    first[12], last[12], first[28] = 0, 0, 'X'
    testing.expect_value(t, dispatch(&port, first[:], out[:]), 0)
    testing.expect(t, r.revoke(&ns, parent))
    testing.expect_value(t, dispatch(&port, tail, out[:]), -36)
    testing.expect(t, port.pending.data == nil)
    n, revision, _, status = r.read_version(&ns, owner, bytes[:], 0)
    testing.expect(t, status == .Ok && revision == 4 && n == 1005 && bytes[0] == 'A')
}

@(test)
envelope_and_kind :: proc(t: ^testing.T) {
    p: Port
    defer destroy(&p)
    _, status := r.publish(&p.local, 0, "pic", {.Read}, {kind=.Image})
    testing.expect_value(t, status, .Ok)
    open := [23]byte{0=1, 12=1, 20='p', 21='i', 22='c'}
    req := [21]byte{0=9}
    testing.expect_value(t, dispatch(&p, open[:], req[4:12]), 8)
    out := make([]byte, 4194305)
    defer delete(out)
    out[0] = 99
    testing.expect_value(t, dispatch(&p, req[:20], out), -39)
    testing.expect_value(t, dispatch(&p, req[:20], out[:4194304]), -38)
    testing.expect_value(t, dispatch(&p, req[:], out[:32]), -33)
    req[19] = 255
    testing.expect_value(t, dispatch(&p, req[:20], out[:32]), -33)
    testing.expect(t, out[0] == 99)
}

@(test)
one_way_publications :: proc(t: ^testing.T) {
    p: Port
    defer destroy(&p)
    open := [23]byte{0=1, 12=2, 20='p', 21='i', 22='n'}
    op := [21]byte{0=4, 20='B'}
    out: [24]byte
    testing.expect_value(t, provide(&p, "pin", {.Read,.Write}), .Invalid)
    testing.expect_value(t, provide(&p, "pin", {.Read}, []byte{'A'}), .Ok)
    testing.expect_value(t, dispatch(&p, open[:], op[4:12]), -35)
    open[12] = 1
    testing.expect_value(t, dispatch(&p, open[:], op[4:12]), 8)
    testing.expect_value(t, dispatch(&p, op[:], out[:]), -35)
    op[0] = 9
    testing.expect_value(t, dispatch(&p, op[:20], out[:]), 17)
    testing.expect(t, out[16] == 'A')
    testing.expect_value(t, provide(&p, "pin", {}), .Ok)
    testing.expect_value(t, provide(&p, "pin", {.Write}), .Ok)
    testing.expect_value(t, dispatch(&p, op[:20], out[:]), -36)
    testing.expect_value(t, dispatch(&p, open[:], op[4:12]), -35)
    open[12] = 2
    testing.expect_value(t, dispatch(&p, open[:], op[4:12]), 8)
    testing.expect_value(t, dispatch(&p, op[:20], out[:]), -35)
    op[0] = 4
    testing.expect_value(t, dispatch(&p, op[:], out[:]), 0)
    data, sent := output(&p, "pin")
    testing.expect(t, sent && string(data) == "B")
    testing.expect_value(t, provide(&p, "pin", {}), .Ok)
    testing.expect_value(t, dispatch(&p, op[:], out[:]), -36)
    _, sent = output(&p, "pin")
    testing.expect(t, !sent)
    ns: r.Namespace
    defer r.destroy(&ns)
    p.shared = &ns
    testing.expect_value(t, provide(&p, "pin", {.Write}), .Denied)
}
