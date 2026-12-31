#+build !freestanding
package resource

import "core:testing"

@(test)
compatible_offers :: proc(t:^testing.T) {
    host:=Offer{device=1,chip=2,region=3,stream=true}
    testing.expect_value(t,negotiate(.Image,host,host),.GPU)
    testing.expect_value(t,negotiate(.Audio,host,host),.DSP)
    testing.expect_value(t,negotiate(.Image,host,{region=3,stream=true}),.Ring)
    testing.expect_value(t,negotiate(.Image,host,{device=2,stream=true}),.Stream)
    testing.expect_value(t,negotiate(.Image,host,{device=2}),.None)
    testing.expect_value(t,negotiate(.Memory,host,{stream=true}),.None)
    testing.expect_value(t,negotiate(.Bento,LOCAL,LOCAL),.Document)
    testing.expect_value(t,negotiate(.Events,LOCAL,LOCAL),.Events)
}

@(test)
isolation_and_revoke :: proc(t:^testing.T) {
    ns:Namespace
    defer destroy(&ns)
    rights:Rights={.Read,.Write,.Observe,.Delegate}
    root,err:=publish(&ns,1,"/dev/notes",rights,{kind=.Bytes,owner=42})
    testing.expect_value(t,err,.Ok)
    original,_:=open(&ns,1,"dev/notes",rights)
    if _,status:=open(&ns,2,"dev/notes",{.Read});status!=.Absent {testing.fail(t)}
    h,status:=bind(&ns,original,2,"mnt/shared",{.Read,.Observe,.Delegate})
    testing.expect_value(t,status,.Ok)
    shared,_:=open(&ns,2,"/mnt/shared",{.Read,.Observe,.Delegate})
    if _,fault:=bind(&ns,shared,3,"priv",{.Write});fault!=.Denied {testing.fail(t)}
    if _,fault:=bind(&ns,shared,3,"view",{.Read});fault!=.Ok {testing.fail(t)}
    viewer,_:=open(&ns,3,"view",{.Read})
    testing.expect_value(t,write(&ns,shared,{}),.Denied)
    testing.expect_value(t,write(&ns,original,[]byte{7,8},1),.Ok)
    testing.expect_value(t,write(&ns,original,[]byte{9},1),.Conflict)
    dirty,_:=changed(&ns,&shared)
    testing.expect(t,dirty)
    dirty,_=changed(&ns,&shared)
    testing.expect(t,!dirty)
    b:[1]byte
    got,issue:=read(&ns,viewer,b[:],1)
    testing.expect(t,issue==.Ok && got==1 && b[0]==8)
    testing.expect(t,revoke(&ns,h))
    if _,fault:=read(&ns,viewer,b[:]);fault!=.Stale {testing.fail(t)}
    testing.expect(t,revoke(&ns,root))
    fresh,_:=publish(&ns,1,"dev/notes",rights,{})
    testing.expect(t,fresh.slot==root.slot && fresh.generation!=root.generation)
    testing.expect_value(t,write(&ns,original,nil),.Stale)
    close(&viewer)
    if _,fault:=stat(&ns,viewer);fault!=.Stale {testing.fail(t)}
}

@(test)
directory :: proc(t:^testing.T) {
    ns:Namespace
    defer destroy(&ns)
    for path in ([]string{"", "/", "a/", "a//b", "//a", "..", "a/./b", "a/../b", "a b", "a\\b"}) {
        if _,ok:=canonical(path);ok {testing.expect(t,!ok,path)}
    }
    for path in ([]string{"dev/midi/0","dev/midi/1","dev/audio"}) {
        if _,err:=publish(&ns,1,path,{.Read},{});err!=.Ok {testing.fail(t)}
    }
    if _,err:=publish(&ns,1,"dev/audio/nested",{.Read},{});err!=.Conflict {testing.fail(t)}
    if _,err:=publish(&ns,2,"dev/hidden",{.Read},{});err!=.Ok {testing.fail(t)}
    names,status:=list(&ns,1,"/dev")
    defer delete(names)
    testing.expect(t,status==.Ok && len(names)==2 && names[0]=="audio" && names[1]=="midi")
}
