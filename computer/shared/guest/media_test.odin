#+build !freestanding
package guest

import "core:testing"
import "../relay"

@(test)
endpoint_request :: proc(t:^testing.T) {
    port: Port
    defer destroy(&port)
    pair := [2]relay.Endpoint{{relay.OFFER,relay.AUDIO,relay.AUDIO_ANY},{relay.REQUEST,relay.AUDIO,relay.AUDIO_ANY}}
    request: [20 + size_of(pair)]byte
    request[0] = 8
    copy(request[20:],(cast(^[size_of(pair)]byte)&pair)[:])
    result: [16]byte
    testing.expect_value(t,dispatch(&port,request[:],result[:]),16)
    testing.expect_value(t,transmute(relay.Profile)result,relay.OPUS_STEREO)
    testing.expect_value(t,dispatch(&port,request[:52],result[:]),-33)
    request[20+size_of(relay.Endpoint)+4] = relay.IMAGE
    testing.expect_value(t,dispatch(&port,request[:],result[:]),-38)
    testing.expect_value(t,transmute(relay.Profile)result,relay.OPUS_STEREO)
    for endpoints in ([2][2]relay.Endpoint{
        {{relay.OFFER,relay.REPLAY,relay.RECORDS},{relay.REQUEST,relay.REPLAY,relay.RECORDS}},
        {{relay.OFFER,relay.AUDIO,relay.PROVIDER_AUDIO},{relay.REQUEST,relay.AUDIO,relay.TIMED_OPUS}},
    }) {
        pair = endpoints
        copy(request[20:],(cast(^[size_of(pair)]byte)&pair)[:])
        testing.expect_value(t,dispatch(&port,request[:],result[:]),-38)
        testing.expect_value(t,transmute(relay.Profile)result,relay.OPUS_STEREO)
    }
}
