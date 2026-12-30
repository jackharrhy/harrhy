// One call runs a slice of one job. The cart owns every continuation and
// chooses the order each tick. No stack, pointer or callback survives a yield.
package jobs

Status :: enum { More, Yield, Done, Failed }

// More requests another unit immediately. Yield stops this slice early,
// for example while waiting for input or the next frame's upload space.
run :: proc(state: ^$T, units: int, $step: proc(^T) -> Status) -> Status {
    if state == nil || units < 0 { return .Failed }
    for _ in 0..<units {
        status := step(state)
        if status != .More { return status }
    }
    return .Yield
}
