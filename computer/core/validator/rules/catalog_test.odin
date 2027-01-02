#+build !freestanding
package rules

import "core:testing"
import vm "core:mem/virtual"

@(test)
route_and_draw_storage_grow_independently :: proc(t:^testing.T) {
    pages :: (size_of(Inventory)+65535)/65536
    mem,err:=vm.reserve((pages+32)*65536)
    assert(err==nil)
    defer vm.release(raw_data(mem),uint(len(mem)))
    assert(vm.commit(raw_data(mem),pages*65536)==nil)
    v:=cast(^Inventory)raw_data(mem)
    initialize(v,pages)
    for i:u32=0;i<129;i+=1 {
        assert(reserve_records(v,13,size_of(sb_route_t),i+1))
        v.prep_sb_routes[i].handle=i+1
        v.sb_routes[i].handle=500+i
    }
    assert(reserve_slug(v,{1,1,1,1,1,1,1,1},65))
    v.batches[64].instance_count=3
    assert(reserve_records(v,9,size_of(sb_vp_t),99))
    for i:u32=0;i<129;i+=1 {
        testing.expect_value(t,v.prep_sb_routes[i].handle,i+1)
        testing.expect_value(t,v.sb_routes[i].handle,i+500)
    }
    testing.expect_value(t,v.batches[64].instance_count,3)
}

@(test)
catalog_indices_are_bounded_by_the_actual_manifest :: proc(t:^testing.T) {
    lease:=new(Inventory)
    defer free(lease)
    set_stage_b_parent(lease,1)
    testing.expect(t,set_catalog_count(lease,257)==257)
    lease.rx_write=FE_RX_HEADER_BYTES
    capacity:=u32(len(lease.rx_buf))
    testing.expect(t,rx_push_app_catalog(lease,0,1,256,257,0,320,200,0,0,0,capacity)==FE_OK)
    testing.expect(t,rx_push_app_catalog(lease,0,2,257,257,0,320,200,0,0,0,capacity)==FE_ERR_INVALID)
    testing.expect(t,rx_push_app_catalog(lease,0,2,1,50,0,320,200,0,0,0,capacity)==FE_ERR_INVALID)
    testing.expect(t,rx_push_launch_req(lease,0,2,256,0,0,capacity)==FE_OK)
    testing.expect(t,rx_push_launch_req(lease,0,3,257,0,0,capacity)==FE_ERR_INVALID)
}
