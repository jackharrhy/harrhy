package main

import "core:crypto/hmac"
import m "../../shared/relay"

// Live publishers cannot precompute a recording index. The operator gives
// the two processes a fresh key for this transfer over their control channel.
// The room never receives it. A page contains tag | index LE | data. Its
// authenticated length distinguishes a full page from the terminal page.
LIVE_TAG :: size_of(m.Digest)
LIVE_PREFIX :: LIVE_TAG + size_of(u32le)

seal_page :: proc(page:[]byte,block:u32le,key:[]byte) {
    index:=block
    copy(page[LIVE_TAG:LIVE_PREFIX],(cast(^[4]byte)&index)[:])
    hmac.sum(.SHA256,page[:LIVE_TAG],page[LIVE_TAG:],key)
}

open_page :: proc(page:[]byte,block:u32le,key:[]byte) -> ([]byte,bool) {
    if len(page)<LIVE_PREFIX || len(page)>m.PAGE {return nil,false}
    index:u32le
    copy((cast(^[4]byte)&index)[:],page[LIVE_TAG:LIVE_PREFIX])
    if index!=block || !hmac.verify(.SHA256,page[:LIVE_TAG],page[LIVE_TAG:],key) {return nil,false}
    return page[LIVE_PREFIX:],true
}
