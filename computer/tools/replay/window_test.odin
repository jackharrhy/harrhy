package main

import "core:testing"
import "core:mem"
import m "../../shared/relay"

@(test)
pipe_recovery :: proc(t:^testing.T) {
    w:=new(Window)
    defer free(w)
    page:[m.PAGE]byte
    testing.expect(t,can_resume(w,0) && !can_resume(w,1))
    for i in 0..<m.PAGES_IN_FLIGHT+3 {
        page[0]=byte(i)
        retain_page(w,page[:])
    }
    testing.expect(t,!can_resume(w,2) && can_resume(w,3))
    for i in 3..<m.PAGES_IN_FLIGHT+3 {
        size:=recall(w,u32le(i),page[:])
        testing.expect(t,size==len(page) && page[0]==byte(i))
    }
    retain_page(w,nil)
    testing.expect(t,!can_resume(w,u32le(w.head)))
    testing.expect(t,recall(w,u32le(w.head-1),page[:])==0 && recall(w,3,page[:])<0)
}

@(test)
reject_wrong_bytes_and_truncation :: proc(t:^testing.T) {
    page:[m.PAGE]byte
    hashes:=[2]m.Digest{m.digest(page[:]),m.digest(nil)}
    index:=mem.slice_to_bytes(hashes[:])
    testing.expect(t,trusted_page(index,0,page[:],false))
    testing.expect(t,trusted_page(index,1,nil,true))
    testing.expect(t,!trusted_page(index,0,nil,true))
    testing.expect(t,!trusted_page(index,1,page[:],false))
    testing.expect(t,!trusted_page(index,2,nil,true))
    page[0]=3
    testing.expect(t,!trusted_page(index,0,page[:],false))
}
