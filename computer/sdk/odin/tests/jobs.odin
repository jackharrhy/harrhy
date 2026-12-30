package tests

import "core:testing"
import "computer:jobs"

Counter :: struct { at, limit: int, waiting: bool }

count :: proc(c: ^Counter) -> jobs.Status {
    if c.waiting { return .Yield }
    if c.at < c.limit { c.at += 1 }
    return c.at == c.limit ? .Done : .More
}

@(test)
cooperative_work :: proc(t: ^testing.T) {
    a := Counter{limit=5}
    b := Counter{limit=2, waiting=true}
    testing.expect(t,jobs.run(&a,0,count) == .Yield && a.at == 0)
    testing.expect(t,jobs.run(&a,2,count) == .Yield && a.at == 2)
    testing.expect(t,jobs.run(&b,5,count) == .Yield && b.at == 0)
    saved := a
    b.waiting = false
    testing.expect(t,jobs.run(&b,5,count) == .Done && b.at == 2)
    testing.expect(t,jobs.run(&a,3,count) == .Done)
    testing.expect(t,jobs.run(&saved,9,count) == .Done && saved == a)
    testing.expect(t,jobs.run(&saved,-1,count) == .Failed)
}
