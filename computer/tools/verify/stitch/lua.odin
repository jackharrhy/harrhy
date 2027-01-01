package main

import "../../../core/lua"
import "../../../core/kv3"
import p "../../../shared/project"

// Authoring can use functions and loops. The normal document reader owns
// reference resolution and graph validation for every frontend.
from_lua :: proc(text:string) -> p.Document {
    rows,err:=lua.run(text,{memory=1<<20,instructions=200_000})
    assert(err=="",err)
    document,ok:=p.decode(kv3.format(rows),memory)
    assert(ok)
    return document
}
