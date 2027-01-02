package fdoc

import "core:strings"
import "core:testing"
import "core:path/filepath"

@(test)
test_load_and_release_includes :: proc(t: ^testing.T) {
	path, _ := filepath.join({filepath.dir(#file), "../../spec/spec.fdoc"}, context.temp_allocator)
	doc, sources, errs := parse_file_with_includes(path)
	defer destroy_sources(&sources)
	defer destroy_document(&doc)
	defer delete(errs)
	testing.expect_value(t, len(errs), 0)
	testing.expect(t, len(sources.paths) > 1)
}

@(test)
test_parse_transclude_and_emit :: proc(t: ^testing.T) {
	src := `@title{Control Plane}

Intro prose with \@literal sign.

@def[abi/handle]{
Opaque 64-bit capability handle.

@struct[Handle align=4 size=8]{
  slot: u32 @ 0
  gen:  u32 @ 4
}
}

@def[abi/rights]{
Scoped access bits.

@bitflags[Rights u16]{
  Read  = 1 << 0
  Write = 1 << 1  // Replace a document
}
}

@fn[cj_open(path: str, rights: Rights) -> Handle]{
Opens a scoped path in the cart namespace.
}

@section[Appendix]{
@transclude[abi/handle]
}
`
	doc, errs := parse("test.fdoc", src)
	defer destroy_document(&doc)
	defer delete(errs)
	testing.expect_value(t, len(errs), 0)

	res := resolve(&doc)
	defer destroy_resolved(&res)
	testing.expect_value(t, len(res.errors), 0)
	testing.expect_value(t, res.title, "Control Plane")
	testing.expect_value(t, len(res.structs), 1)
	testing.expect_value(t, len(res.enums), 1)
	testing.expect_value(t, len(res.fns), 1)

	json := emit_json(&res)
	defer delete(json)
	testing.expect(t, strings.contains(json, `"sectionId":"appendix"`))
	testing.expect(t, !strings.contains(json, "sectionNumber"))
	testing.expect(t, strings.contains(json, `"description":"Replace a document"`))

	// Verify backlink provenance recorded on abi/handle
	anchor, ok := res.anchors["abi/handle"]
	testing.expect(t, ok, "abi/handle anchor should exist")
	testing.expect_value(t, len(anchor.backlinks), 1)

	// Verify C header output has _Static_assert and transcluded doc comment
	c_hdr := emit_c_header(&res, "TEST_H")
	defer delete(c_hdr)
	testing.expect(t, strings.contains(c_hdr, "_Static_assert(sizeof(Handle) == 8"), "C header should assert Handle size")
	testing.expect(t, strings.contains(c_hdr, "_Alignof(Handle) == 4"))
	testing.expect(t, strings.contains(c_hdr, "offsetof(Handle, gen) == 4"), "C header should assert gen offset")
	testing.expect(t, strings.contains(c_hdr, "#define Rights_Write ((Rights)2ULL)"), "C header should emit bitflags")
	testing.expect(t, strings.contains(c_hdr, "Handle cj_open(const char * path, Rights rights);"), "C header should emit fn")

	// Verify Odin output
	odin_out := emit_odin(&res, "spec")
	defer delete(odin_out)
	testing.expect(t, strings.contains(odin_out, "#assert(size_of(Handle) == 8)"), "Odin output should assert Handle size")
	testing.expect(t, strings.contains(odin_out, "Rights :: bit_set[Rights_Bit; u16]"))

	// Verify Typst output expands transclusion
	typ_out := emit_typst(&res)
	defer delete(typ_out)
	testing.expect(t, strings.contains(typ_out, "Transcluded from `abi/handle`"), "Typst output should show transclusion")

	// Verify Display List layout + PDF output
	layout := layout_document(&res)
	defer destroy_layout(&layout)
	testing.expect(t, len(layout.pages) >= 1, "layout should produce at least one page")
	pdf := emit_pdf(&layout)
	defer delete(pdf)
	pdf_str := string(pdf)
	testing.expect(t, strings.has_prefix(pdf_str, "%PDF-1.4"), "PDF should start with %PDF-1.4 header")
	testing.expect(t, strings.contains(pdf_str, "%%EOF"), "PDF should end with %%EOF")
}

@(test)
test_reject_lossy_declarations :: proc(t: ^testing.T) {
	cases := [?]string{
		"@fn[read(buf, len: u32) -> i32]{}",
		"@fn[read(buf: bytes) ->]{}",
		"@bitflags[Rights u64]{ Delegate = 1 << 64 }",
		"@bitflags[Rights u8]{ Write = 1 << 8 }",
		"@bitflags[Rights u8]{ Write = 3 }",
		"@enum[Kind u8]{ A = 1\n B = 1 }",
		"@enum[Kind u8]{ A = 1\n A = 2 }",
		"@enum[Kind u8]{}",
		"@sequence{A -> B}",
		"@pic{A -> B -> C}",
		"@require[edit]{Save.}@def[edit]{Duplicate.}",
		"@require[]{No name.}",
	}
	for src in cases {
		doc, errs := parse("bad.fdoc", src)
		defer destroy_document(&doc)
		defer delete(errs)
		testing.expect_value(t, len(errs), 0)
		res := resolve(&doc)
		defer destroy_resolved(&res)
		testing.expect(t, len(res.errors) > 0, src)
	}
}

@(test)
test_diagrams_and_explicit_uses :: proc(t: ^testing.T) {
	doc, errs := parse("diagram.fdoc", `@def[kind]{@enum[Kind u16]{Audio = 3}}
@fn[inspect() -> void]{See @ref[kind]{the resource type}.}
@pic{Wall -> Song : edit
Pattern -> Song : edit
Song -> Speakers : audio}
@sequence{Editor -> Host : request
Host --> Editor : reply}`)
	defer destroy_document(&doc)
	defer delete(errs)
	testing.expect_value(t, len(errs), 0)
	res := resolve(&doc)
	defer destroy_resolved(&res)
	testing.expect_value(t, len(res.errors), 0)
	md := emit_markdown(&res)
	defer delete(md)
	testing.expect(t, strings.contains(md, "Kind :: enum u16"))
	testing.expect(t, strings.contains(md, "n2 -->|\"edit\"| n1"))
	testing.expect(t, strings.contains(md, "n1 -->|\"audio\"| n3"))
	testing.expect(t, strings.contains(md, "n1-->>n0: reply"))
	json := emit_json(&res)
	defer delete(json)
	testing.expect(t, strings.contains(json, `"refs":["kind"]`))
}

@(test)
test_link_requirement :: proc(t: ^testing.T) {
	doc, errs := parse("test.fdoc", `@require[edit]{Conflicting edits fail.}See @ref[edit]{saving}.`)
	defer destroy_document(&doc)
	defer delete(errs)
	testing.expect_value(t, len(errs), 0)
	res := resolve(&doc)
	defer destroy_resolved(&res)
	testing.expect_value(t, len(res.errors), 0)
	md := emit_markdown(&res)
	defer delete(md)
	testing.expect(t, strings.contains(md, `<a id="edit"></a>`))
	testing.expect(t, strings.contains(md, "See [saving](#edit)."))
	testing.expect(t, strings.contains(md, "Conformance check `edit`"))
}

@(test)
test_cycle_detection :: proc(t: ^testing.T) {
	src := `@def[a]{ @transclude[b] }
@def[b]{ @transclude[a] }
@transclude[a]
`
	doc, errs := parse("cycle.fdoc", src)
	defer destroy_document(&doc)
	defer delete(errs)
	testing.expect_value(t, len(errs), 0)

	res := resolve(&doc)
	defer destroy_resolved(&res)
	testing.expect(t, len(res.errors) > 0, "cyclic transclusion should report an error")
}

@(test)
test_decisions :: proc(t:^testing.T) {
    doc, errs := parse("choice.fdoc", `@require[route]{Retain the old edge.}
@def[term]{A named edge.}
@decision[why/edges]{See @ref[route]{replacement}. @transclude[term]}`)
    defer destroy_document(&doc)
    defer delete(errs)
    res := resolve(&doc)
    defer destroy_resolved(&res)
    testing.expect_value(t,len(res.errors),0)
    json := emit_json(&res)
    defer delete(json)
    testing.expect(t,strings.count(json,`"from":"why/edges"`)==2)
    testing.expect(t,"why/edges" in res.anchors)
    for bad in ([]string{
        `@decision[x]{Orphan.}`,
        `@decision[x]{@ref[x]{Circular.}}`,
        `@def[a]{A.} @decision[x]{@ref[a]{@require[b]{Hidden.}}}`,
        `@decision[x]{@require[y]{Hidden rule.}}`,
        `@def[x]{First.} @decision[x]{@ref[x]{duplicate}}`,
    }) {
        d, errors := parse("bad.fdoc",bad)
        defer destroy_document(&d)
        defer delete(errors)
        result:=resolve(&d)
        defer destroy_resolved(&result)
        testing.expect(t,len(result.errors)>0)
    }
}
