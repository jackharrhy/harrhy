package workers

import "base:intrinsics"
import "core:testing"

// Each store must run exactly once even if the caller wakes fewer helpers
// than there are stores, or claims a helper's slice before it wakes.
@(test)
resize_dispatch :: proc(t:^testing.T) {
    pool:Realtime
    capacity:=prepare_realtime(&pool)
    defer stop_realtime(&pool)
    pool.pinned=false
    for tick in 0..<256 {
        hits:[17]int
        count:=1+(tick*5)%len(hits)
        width:=1+tick%min(count,capacity)
        used:=run_realtime(&pool,count,width,&hits,proc(data:rawptr,i,lane:int) {
            slots:=cast(^[17]int)data
            intrinsics.atomic_add(&slots[i],1)
        })
        testing.expect(t,used==width)
        for n,i in hits {testing.expect(t,n==int(i<count))}
    }
}
