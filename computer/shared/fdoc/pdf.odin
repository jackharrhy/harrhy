// Zero-dependency PDF 1.4 emitter for Document_Layout.
// Embeds Inter-Regular.ttf (or any supplied TrueType font) directly via
// /FontFile2 + /Widths computed by vendor:stb/truetype, plus built-in Courier
// for monospace blocks. No Cairo, Skia, or HarfBuzz required.
package fdoc

import "core:fmt"
import "core:strings"

@(private)
pdf_escape :: proc(b: ^strings.Builder, s: string) {
	for i := 0; i < len(s); i += 1 {
		ch := s[i]
		// Map common UTF-8 typographic punctuation to WinAnsiEncoding octal codes
		if ch == 0xE2 && i + 2 < len(s) && s[i + 1] == 0x80 {
			switch s[i + 2] {
			case 0x94: // em-dash —
				strings.write_string(b, "\\227")
				i += 2
				continue
			case 0x93: // en-dash –
				strings.write_string(b, "\\226")
				i += 2
				continue
			case 0x98, 0x99: // curly single quotes
				strings.write_byte(b, '\'')
				i += 2
				continue
			case 0x9C, 0x9D: // curly double quotes
				strings.write_byte(b, '"')
				i += 2
				continue
			}
		}
		switch ch {
		case '(', ')', '\\':
			strings.write_byte(b, '\\')
			strings.write_byte(b, ch)
		case:
			if ch >= 32 && ch < 127 {
				strings.write_byte(b, ch)
			} else if ch < 0x80 {
				strings.write_byte(b, ' ')
			}
		}
	}
}

@(private)
Pdf_Writer :: struct {
	buf:     strings.Builder,
	offsets: [dynamic]int,
}

@(private)
begin_obj :: proc(w: ^Pdf_Writer) -> int {
	id := len(w.offsets) + 1
	append(&w.offsets, strings.builder_len(w.buf))
	fmt.sbprintf(&w.buf, "%d 0 obj\n", id)
	return id
}

@(private)
end_obj :: proc(w: ^Pdf_Writer) {
	strings.write_string(&w.buf, "endobj\n")
}

emit_pdf :: proc(layout: ^Document_Layout, metrics: ^Font_Metrics = nil, ttf_bytes: []u8 = nil, allocator := context.allocator) -> []u8 {
	w: Pdf_Writer
	strings.builder_init(&w.buf, allocator)
	defer delete(w.offsets)

	strings.write_string(&w.buf, "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")

	// Reserve object IDs:
	//   1 = Catalog
	//   2 = Pages
	//   3 = Regular font (Inter TrueType if provided, else Helvetica)
	//   4 = Mono font (Courier)
	//   If embedding TTF: 5 = FontDescriptor, 6 = FontFile2 stream
	embed_ttf := metrics != nil && metrics.has_ttf && len(ttf_bytes) > 0
	first_page_id := 7 if embed_ttf else 5
	num_pages := len(layout.pages)

	// 1: Catalog
	begin_obj(&w)
	strings.write_string(&w.buf, "<< /Type /Catalog /Pages 2 0 R >>\n")
	end_obj(&w)

	// 2: Pages
	begin_obj(&w)
	strings.write_string(&w.buf, "<< /Type /Pages /Kids [")
	for i := 0; i < num_pages; i += 1 {
		page_obj_id := first_page_id + i * 2
		fmt.sbprintf(&w.buf, " %d 0 R", page_obj_id)
	}
	fmt.sbprintf(&w.buf, " ] /Count %d >>\n", num_pages)
	end_obj(&w)

	// 3: Regular font (Inter-Regular.ttf or fallback Helvetica)
	begin_obj(&w)
	if embed_ttf {
		strings.write_string(&w.buf, "<< /Type /Font /Subtype /TrueType /BaseFont /Inter-Regular /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 255 /FontDescriptor 5 0 R /Widths [")
		for cp in 32 ..< 256 {
			fmt.sbprintf(&w.buf, " %d", metrics.widths[cp])
		}
		strings.write_string(&w.buf, " ] >>\n")
	} else {
		strings.write_string(&w.buf, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\n")
	}
	end_obj(&w)

	// 4: Mono font
	begin_obj(&w)
	strings.write_string(&w.buf, "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>\n")
	end_obj(&w)

	if embed_ttf {
		// 5: FontDescriptor
		ascent := i32(f32(metrics.ascent) * metrics.em_scale)
		descent := i32(f32(metrics.descent) * metrics.em_scale)
		begin_obj(&w)
		fmt.sbprintf(&w.buf,
			"<< /Type /FontDescriptor /FontName /Inter-Regular /Flags 32 /FontBBox [-200 %d 1200 %d] /ItalicAngle 0 /Ascent %d /Descent %d /CapHeight %d /StemV 80 /FontFile2 6 0 R >>\n",
			descent, ascent, ascent, descent, ascent * 3 / 4)
		end_obj(&w)

		// 6: FontFile2 raw TrueType stream
		begin_obj(&w)
		fmt.sbprintf(&w.buf, "<< /Length %d /Length1 %d >>\nstream\n", len(ttf_bytes), len(ttf_bytes))
		strings.write_bytes(&w.buf, ttf_bytes)
		strings.write_string(&w.buf, "\nendstream\n")
		end_obj(&w)
	}

	// Emit each Page + its Content Stream
	for p, idx in layout.pages {
		content_id := first_page_id + idx * 2 + 1

		// Page object
		begin_obj(&w)
		fmt.sbprintf(&w.buf,
			"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %.2f %.2f] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents %d 0 R >>\n",
			p.width, p.height, content_id)
		end_obj(&w)

		// Content stream
		cs: strings.Builder
		strings.builder_init(&cs, context.temp_allocator)
		for op in p.ops {
			switch op.kind {
			case .Rect:
				py := p.height - op.y - op.h
				if op.has_fill && op.has_stroke {
					fmt.sbprintf(&cs, "%.3f %.3f %.3f rg %.3f %.3f %.3f RG %.2f w %.2f %.2f %.2f %.2f re B\n",
						op.fill.r, op.fill.g, op.fill.b,
						op.color.r, op.color.g, op.color.b,
						op.stroke_w, op.x, py, op.w, op.h)
				} else if op.has_fill {
					fmt.sbprintf(&cs, "%.3f %.3f %.3f rg %.2f %.2f %.2f %.2f re f\n",
						op.fill.r, op.fill.g, op.fill.b, op.x, py, op.w, op.h)
				} else if op.has_stroke {
					fmt.sbprintf(&cs, "%.3f %.3f %.3f RG %.2f w %.2f %.2f %.2f %.2f re S\n",
						op.color.r, op.color.g, op.color.b, op.stroke_w, op.x, py, op.w, op.h)
				}
			case .Line:
				py0 := p.height - op.y
				py1 := p.height - op.h
				fmt.sbprintf(&cs, "%.3f %.3f %.3f RG %.2f w %.2f %.2f m %.2f %.2f l S\n",
					op.color.r, op.color.g, op.color.b, op.stroke_w, op.x, py0, op.w, py1)
			case .Text:
				py := p.height - op.y
				font_ref := "/F2" if op.style == .Mono else "/F1"
				// Synthetic crisp weight for Bold when using a single Regular face (Tr 2 = fill+stroke)
				if op.style == .Bold {
					fmt.sbprintf(&cs, "BT %.3f %.3f %.3f rg %.3f %.3f %.3f RG %.2f w 2 Tr %s %.2f Tf %.2f %.2f Td (",
						op.color.r, op.color.g, op.color.b,
						op.color.r, op.color.g, op.color.b,
						op.size * 0.032, font_ref, op.size, op.x, py)
					pdf_escape(&cs, op.text)
					strings.write_string(&cs, ") Tj 0 Tr ET\n")
				} else {
					fmt.sbprintf(&cs, "BT %.3f %.3f %.3f rg %s %.2f Tf %.2f %.2f Td (",
						op.color.r, op.color.g, op.color.b,
						font_ref, op.size, op.x, py)
					pdf_escape(&cs, op.text)
					strings.write_string(&cs, ") Tj ET\n")
				}
			}
		}

		stream_str := strings.to_string(cs)
		begin_obj(&w)
		fmt.sbprintf(&w.buf, "<< /Length %d >>\nstream\n", len(stream_str))
		strings.write_string(&w.buf, stream_str)
		strings.write_string(&w.buf, "endstream\n")
		end_obj(&w)
	}

	// XRef table
	xref_offset := strings.builder_len(w.buf)
	fmt.sbprintf(&w.buf, "xref\n0 %d\n", len(w.offsets) + 1)
	strings.write_string(&w.buf, "0000000000 65535 f \n")
	for off in w.offsets {
		fmt.sbprintf(&w.buf, "%010d 00000 n \n", off)
	}
	fmt.sbprintf(&w.buf, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n",
		len(w.offsets) + 1, xref_offset)

	out := make([]u8, strings.builder_len(w.buf), allocator)
	copy(out, transmute([]u8)strings.to_string(w.buf))
	strings.builder_destroy(&w.buf)
	return out
}
