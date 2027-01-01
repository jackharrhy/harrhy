#+build !freestanding
package resource

import "core:fmt"
import "core:mem"
import "core:testing"

@(test)
list_interleaved :: proc(t:^testing.T) {
    ns:Namespace
    defer destroy(&ns)
    rights:=Rights{.Read}
    publish(&ns,1,"proc/leaf",rights,{})
    publish(&ns,2,"proc/private",rights,{})
    old:Handle
    for i in 0..<165 {
        buf:[64]byte
        path:=fmt.bprintf(buf[:],"proc/d%02d/%d",i%33,i)
        h,status:=publish(&ns,1,path,rights,{})
        testing.expect_value(t,status,.Ok)
        if i==0 {old=h}
        if i==65 || i==164 {
            names,result:=list(&ns,1,"proc")
            defer delete(names)
            testing.expect_value(t,result,.Ok)
            testing.expect_value(t,len(names),34)
            for value,j in names {
                expected:=fmt.bprintf(buf[:],"d%02d",j) if j<33 else "leaf"
                testing.expect_value(t,value,expected)
            }
        }
    }
    testing.expect(t,revoke(&ns,old))
    names,status:=list(&ns,1,"/proc")
    defer delete(names)
    testing.expect(t,status==.Ok && len(names)==34 && names[0]=="d00")
}

@(test)
list_oom :: proc(t:^testing.T) {
    ns:Namespace
    defer destroy(&ns)
    for i in 0..<150 {
        buf:[64]byte
        path:=fmt.bprintf(buf[:],"proc/%d/leaf",i)
        publish(&ns,1,path,{.Read},{})
    }
    rev:=ns.revision
    for path in ([]string{"/proc/1","/proc"}) {
        context.allocator=mem.nil_allocator()
        names,status:=list(&ns,1,path)
        testing.expect(t,status==.Exhausted && names==nil)
    }
    testing.expect_value(t,ns.revision,rev)
}
