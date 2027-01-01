package lua

import "core:testing"
import "core:strings"
import "../kv3"

@(test)
reject_bad_values :: proc(t:^testing.T) {
    context.allocator=context.temp_allocator
    for code in ([]string{
        "while true do end",
        "local t={} t.x=t return t",
        "return {[5]=1}",
        "return {1, field=2}",
        "return 0/0",
        "return {__kv3_type='color',v={1}}",
        "return function() end",
        "local x='abc' for i=1,24 do x=x..x end return x",
    }) {
        _,issue:=run(code,{memory=256*1024,instructions=40_000})
        testing.expect(t,issue!="",code)
    }
}

@(test)
literal_round_trip :: proc(t:^testing.T) {
    context.allocator=context.temp_allocator
    data:=kv3.Builder{}
    at:=kv3.begin(&data,"",.Object)
    kv3.put_text(&data,"switch","\n\"};return {}--\\")
    kv3.put(&data,"lit",.Bool,{integer=1})
    kv3.finish(&data,at)
    code:strings.Builder
    strings.write_string(&code,"assert(not os and not io and not debug and not load and not require) return ")
    literal(&code,data.nodes[:],0)
    result,err:=run(strings.to_string(code),{memory=256*1024,instructions=40_000})
    testing.expect(t,err=="",err)
    testing.expect(t,kv3.text(result,0,"switch")==kv3.text(data.nodes[:],0,"switch"))
    testing.expect(t,kv3.flag(result,0,"lit"))
}
