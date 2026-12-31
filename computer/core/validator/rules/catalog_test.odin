#+build !freestanding
package rules

import "core:testing"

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
