// Generate the shared, pointer-free light record and its two-way field bindings.
// Both source readers instantiate the same decoder. No reflection in the guest.
package main

import "core:fmt"
import "core:os"
import "core:strings"
import kv "../../core/kv3"

Field :: struct {
    name, ty, def, min, max: string,
    values: [dynamic]string,
    required: bool,
}

record :: proc(r: kv.Document, path: []string, name, prefix: string, subset: bool) -> string {
    at := 0
    for key in path { at = kv.get(r, at, key); assert(at>=0,key) }
    assert(at >= 0)
    fields: [dynamic]Field
    for i := at+1; i < r[at].next; i = r[i].next {
        if subset && kv.text(r, i, "record") != name { continue }
        f := Field{name = r[i].key,required=kv.flag(r,i,"required")}
        switch kv.text(r, i, "type") {
        case "int": f.ty = "i64"
        case "string": f.ty = "string"
        case "float": f.ty = "f64"
        case "color": f.ty = "[4]f64"
        case "bool": f.ty = "bool"
        case "enum":
            f.ty = fmt.aprintf("%s_Type",name)
            a := kv.get(r,i,"values")
            assert(a >= 0)
            for j := a+1; j < r[a].next; j = r[j].next {
                append(&f.values, r[j].value.text[0])
            }
        case: panic("unsupported record field")
        }
        for key, j in ([?]string{"default","min","max"}) {
            k := kv.get(r,i,key)
            if k < 0 { continue }
            s := ""
            #partial switch r[k].kind {
            case .String: s = fmt.aprintf(".%s",strings.to_pascal_case(r[k].value.text[0]))
            case .Int: s = fmt.aprintf("%d", r[k].value.integer)
            case .Float: s = fmt.aprintf("%v", r[k].value.vector[0])
            case .Bool: s = "true" if r[k].value.integer != 0 else "false"
            case .Color:
                c := r[k].value.vector
                s = fmt.aprintf("{{%v,%v,%v,%v}}", c[0],c[1],c[2],c[3])
            case: panic("unsupported default")
            }
            switch j {
            case 0: f.def = s
            case 1: f.min = s
            case 2: f.max = s
            }
        }
        append(&fields,f)
    }
    assert(len(fields)>0)
    b := strings.builder_make()
    w :: strings.write_string
    p :: fmt.sbprintf
    w(&b,"// Generated from schemas/fmap.fschema by tools/mapgen.\npackage mapdata\n\n")
    for f in fields {
        if len(f.values)==0 { continue }
        p(&b,"%s :: enum u8 {{",f.ty)
        for v in f.values { p(&b," %s,",strings.to_pascal_case(v)) }
        p(&b," }}\n%s_Names := [?]string{{",f.ty)
        for v in f.values { p(&b," %q,",v) }
        w(&b," }\n")
    }
    p(&b,"%s :: struct {{\n",name)
    for f in fields { p(&b,"\t%s: %s,\n",f.name,f.ty) }
    p(&b,"}}\n\n%s_Field :: enum u8 {{\n",name)
    for f in fields { p(&b,"\t%s,\n",f.name) }
    p(&b,"}}\n\n%s_field :: proc(l: %s, field: %s_Field) -> (string, Atom) {{\n\tswitch field {{\n",prefix,name,name)
    for f in fields {
        expr := fmt.aprintf("l.%s",f.name)
        if len(f.values)>0 { expr = fmt.aprintf("%s_Names[%s]",f.ty,expr) }
        p(&b,"\tcase .%s: return %q, %s\n",f.name,f.name,expr)
    }
    w(&b,"\t}\n\tunreachable()\n}\n\n")
    p(&b,"read_%s :: proc(src: $T, $get: proc(s: T, key: string) -> Atom) -> (%s, string) {{\n\tl := %s{{\n",prefix,name,name)
    for f in fields { if f.def!="" { p(&b,"\t\t%s = %s,\n",f.name,f.def) } }
    w(&b,"\t}\n")
    for f in fields {
        ty := "string" if len(f.values)>0 else f.ty
        p(&b,"\tif a := get(src, %q); a != nil {{\n",f.name)
        if ty=="f64" {
            w(&b,"\t\tv, ok := number(a)\n")
        } else { p(&b,"\t\tv, ok := a.(%s)\n",ty) }
        w(&b,"\t\tif !ok")
        if ty=="f64" { w(&b," || !finite(v)") }
        if f.min!="" { p(&b," || v < %s",f.min) }
        if f.max!="" { p(&b," || v > %s",f.max) }
        p(&b," {{ return {{}}, \"invalid %s\" }}\n", f.name)
        if ty=="[4]f64" { w(&b,"\t\tfor x in v { if !finite(x) { return {}, \"invalid color\" } }\n") }
        if len(f.values)>0 {
            w(&b,"\t\tswitch v {\n")
            for v in f.values { p(&b,"\t\tcase %q: l.%s = .%s\n",v,f.name,strings.to_pascal_case(v)) }
            p(&b,"\t\tcase: return {{}}, \"unknown %s\"\n\t\t}}\n",f.name)
        } else { p(&b,"\t\tl.%s = v\n", f.name) }
        w(&b,"\t}")
        if f.required { p(&b," else {{ return {{}}, \"missing %s\" }}",f.name) }
        w(&b,"\n")
    }
    p(&b,"\terr := validate_%s(&l)\n\treturn l, err\n}}\n",prefix)
    return strings.to_string(b)
}

check :: proc(path,text:string) {
    old, err := os.read_entire_file(path,context.allocator)
    if err==nil && string(old)==text { return }
    if len(os.args)>1 && os.args[1]=="--check" {
        fmt.eprintln("stale",path,"run odin run tools/mapgen")
        os.exit(1)
    }
    assert(os.write_entire_file(path,transmute([]byte)text)==nil)
}

main :: proc() {
    src := #load("../../schemas/fmap.fschema", string)
    d, e := kv.parse(src)
    assert(e.line==0)
    check("engine/mapdata/light.gen.odin",record(d,{"types","Brush","fields"},"Light","light",true))
    check("engine/mapdata/patch.gen.odin",record(d,{"types","MapWire","variants","patch"},"Patch","patch",false))
}
