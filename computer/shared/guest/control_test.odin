#+build !freestanding
package guest

import le "core:encoding/endian"
import "core:testing"

@(test)
init_grant_lifetime :: proc(t:^testing.T) {
    port:Port
    defer destroy(&port)
    payload := [3]byte{1,2,3}
    testing.expect(t, resume(&port, payload[:]))
    request: [128]byte
    out: [24]byte
    request[0], request[12] = 1, 3
    n := 20 + copy(request[20:], transmute([]byte)string("mnt/resume/state.fgs1"))
    testing.expect_value(t,dispatch(&port,request[:n],out[:]),-35)
    request[12] = 1
    testing.expect_value(t,dispatch(&port,request[:n],out[:]),8)
    copy(request[4:12],out[:8])
    request[0], request[12] = 3, 0
    testing.expect_value(t,dispatch(&port,request[:20],out[:]),3)
    testing.expect_value(t,out[2],3)
    resumed(&port)
    testing.expect_value(t,dispatch(&port,request[:20],out[:]),-36)
    testing.expect(t,resume(&port,payload[:]))
    testing.expect_value(t,dispatch(&port,request[:20],out[:]),-36)
}

@(test)
malformed_input :: proc(t:^testing.T) {
    port:Port
    defer destroy(&port)
    request: [1025]byte
    out: [24]byte
    request[0], request[12] = 1, 1
    for n in 0..<20 {
        testing.expect_value(t,dispatch(&port,request[:n],out[:]),-33)
    }
    testing.expect_value(t,dispatch(&port,request[:],out[:]),-33)
    request[20] = 255
    testing.expect_value(t,dispatch(&port,request[:21],out[:]),-33)
    n := 20 + copy(request[20:], transmute([]byte)string("/env/scratch"))
    testing.expect_value(t,dispatch(&port,request[:n],out[:7]),-33)
    le.put_u64(request[12:],.Little,0x10001)
    testing.expect_value(t,dispatch(&port,request[:n],out[:]),-33)
    testing.expect_value(t,len(port.files),0)
}
