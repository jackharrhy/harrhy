// Device-independent page layout engine for .fdoc.
// Converts a Resolved document into positioned Pages of Draw_Ops (text, rects,
// lines) — the exact same Display List can be drawn on GPU via Slug in-game
// OR exported directly to PDF for physical paper printing.
package fdoc

import "core:fmt"
import "core:strings"
import stbtt "vendor:stb/truetype"

Color :: struct {
	r, g, b: f32, // 0..1
}

Font_Style :: enum {
	Regular,
	Bold,
	Mono,
}

Draw_Kind :: enum {
	Text,
	Rect,
	Line,
}

Draw_Op :: struct {
	kind:       Draw_Kind,
	x, y:       f32, // Top-left origin in points (1 pt = 1/72 in); PDF flips Y on export.
	w, h:       f32, // Rect size, or (x2, y2) for Line
	size:       f32, // Font size in pt (for Text)
	stroke_w:   f32,
	style:      Font_Style,
	color:      Color,
	has_fill:   bool,
	fill:       Color,
	has_stroke: bool,
	text:       string,
}

Page :: struct {
	width, height: f32,
	ops:           [dynamic]Draw_Op,
}

Document_Layout :: struct {
	pages: [dynamic]Page,
}

Font_Metrics :: struct {
	has_ttf:  bool,
	info:     stbtt.fontinfo,
	ascent:   i32,
	descent:  i32,
	line_gap: i32,
	widths:   [256]i32, // PDF 1000-unit glyph widths for WinAnsi/ASCII 0..255
	em_scale: f32,      // 1000.0 / units_per_em
}

init_font_metrics :: proc(ttf_bytes: []u8) -> (m: Font_Metrics, ok: bool) {
	if len(ttf_bytes) == 0 {
		return m, false
	}
	if !stbtt.InitFont(&m.info, raw_data(ttf_bytes), 0) {
		return m, false
	}
	stbtt.GetFontVMetrics(&m.info, &m.ascent, &m.descent, &m.line_gap)
	m.em_scale = stbtt.ScaleForMappingEmToPixels(&m.info, 1000.0)
	if m.em_scale <= 0 {
		m.em_scale = 1.0
	}
	for cp in 32 ..< 256 {
		adv, lsb: i32
		stbtt.GetCodepointHMetrics(&m.info, rune(cp), &adv, &lsb)
		m.widths[cp] = i32(f32(adv) * m.em_scale + 0.5)
	}
	m.has_ttf = true
	return m, true
}

measure_text :: proc(m: ^Font_Metrics, text: string, size: f32, style: Font_Style) -> f32 {
	if style == .Mono {
		return f32(len(text)) * size * 0.60
	}
	if m != nil && m.has_ttf {
		total: f32 = 0
		for i := 0; i < len(text); i += 1 {
			ch := text[i]
			w := m.widths[ch]
			if w == 0 {
				w = 500
			}
			total += f32(w) * (size / 1000.0)
		}
		if style == .Bold {
			total *= 1.04
		}
		return total
	}
	return f32(len(text)) * size * (0.54 if style == .Bold else 0.50)
}

destroy_layout :: proc(l: ^Document_Layout) {
	for &p in l.pages {
		for op in p.ops {
			if op.kind == .Text {
				delete(op.text)
			}
		}
		delete(p.ops)
	}
	delete(l.pages)
}

@(private)
Layouter :: struct {
	metrics:    ^Font_Metrics,
	layout:     Document_Layout,
	page_w:     f32,
	page_h:     f32,
	margin_x:   f32,
	margin_top: f32,
	margin_bot: f32,
	cursor_y:   f32,
	indent_x:   f32,
}

@(private)
COLOR_INK :: Color{0.11, 0.12, 0.14}
@(private)
COLOR_MUTED :: Color{0.42, 0.45, 0.50}
@(private)
COLOR_RULE :: Color{0.82, 0.84, 0.87}
@(private)
COLOR_TINT :: Color{0.96, 0.965, 0.975}
@(private)
COLOR_ACCENT :: Color{0.22, 0.38, 0.66}
@(private)
COLOR_HEADER_BG :: Color{0.92, 0.935, 0.96}

@(private)
new_page :: proc(ly: ^Layouter) {
	append(&ly.layout.pages, Page{width = ly.page_w, height = ly.page_h})
	ly.cursor_y = ly.margin_top
}

@(private)
cur_page :: proc(ly: ^Layouter) -> ^Page {
	if len(ly.layout.pages) == 0 {
		new_page(ly)
	}
	return &ly.layout.pages[len(ly.layout.pages) - 1]
}

@(private)
ensure_space :: proc(ly: ^Layouter, needed: f32) {
	if len(ly.layout.pages) == 0 || ly.cursor_y + needed > ly.page_h - ly.margin_bot {
		new_page(ly)
	}
}

@(private)
content_x :: proc(ly: ^Layouter) -> f32 {
	return ly.margin_x + ly.indent_x
}

@(private)
content_w :: proc(ly: ^Layouter) -> f32 {
	return ly.page_w - 2 * ly.margin_x - ly.indent_x
}

@(private)
emit_text :: proc(ly: ^Layouter, x, y, size: f32, style: Font_Style, color: Color, text: string) {
	if text == "" {
		return
	}
	p := cur_page(ly)
	append(&p.ops, Draw_Op{
		kind  = .Text,
		x     = x,
		y     = y,
		size  = size,
		style = style,
		color = color,
		text  = strings.clone(text),
	})
}

@(private)
emit_rect :: proc(ly: ^Layouter, x, y, w, h: f32, has_fill: bool, fill: Color, has_stroke: bool, stroke: Color, stroke_w: f32 = 0.5) {
	p := cur_page(ly)
	append(&p.ops, Draw_Op{
		kind       = .Rect,
		x          = x,
		y          = y,
		w          = w,
		h          = h,
		has_fill   = has_fill,
		fill       = fill,
		has_stroke = has_stroke,
		color      = stroke,
		stroke_w   = stroke_w,
	})
}

@(private)
emit_line :: proc(ly: ^Layouter, x0, y0, x1, y1: f32, color: Color, stroke_w: f32 = 0.6) {
	p := cur_page(ly)
	append(&p.ops, Draw_Op{
		kind     = .Line,
		x        = x0,
		y        = y0,
		w        = x1,
		h        = y1,
		color    = color,
		stroke_w = stroke_w,
	})
}

// Wrap a single paragraph into lines fitting max_w.
@(private)
wrap_paragraph :: proc(ly: ^Layouter, text: string, size: f32, style: Font_Style, max_w: f32, color: Color) {
	words := strings.fields(text, context.temp_allocator)
	if len(words) == 0 {
		return
	}
	leading := size * 1.42
	line_buf: strings.Builder
	strings.builder_init(&line_buf, context.temp_allocator)
	line_w: f32 = 0
	space_w := measure_text(ly.metrics, " ", size, style)

	for w in words {
		ww := measure_text(ly.metrics, w, size, style)
		if strings.builder_len(line_buf) > 0 && line_w + space_w + ww > max_w {
			ensure_space(ly, leading)
			emit_text(ly, content_x(ly), ly.cursor_y + size, size, style, color, strings.to_string(line_buf))
			ly.cursor_y += leading
			strings.builder_reset(&line_buf)
			line_w = 0
		}
		if strings.builder_len(line_buf) > 0 {
			strings.write_byte(&line_buf, ' ')
			line_w += space_w
		}
		strings.write_string(&line_buf, w)
		line_w += ww
	}
	if strings.builder_len(line_buf) > 0 {
		ensure_space(ly, leading)
		emit_text(ly, content_x(ly), ly.cursor_y + size, size, style, color, strings.to_string(line_buf))
		ly.cursor_y += leading
	}
	ly.cursor_y += 5
}

@(private)
layout_prose :: proc(ly: ^Layouter, raw: string) {
	// Split on blank lines into paragraphs
	para: strings.Builder
	strings.builder_init(&para, context.temp_allocator)
	rest := raw
	for line in strings.split_lines_iterator(&rest) {
		t := strings.trim_space(line)
		if t == "" {
			if strings.builder_len(para) > 0 {
				wrap_paragraph(ly, strings.to_string(para), 10.2, .Regular, content_w(ly), COLOR_INK)
				strings.builder_reset(&para)
			}
		} else {
			if strings.builder_len(para) > 0 {
				strings.write_byte(&para, ' ')
			}
			strings.write_string(&para, t)
		}
	}
	if strings.builder_len(para) > 0 {
		wrap_paragraph(ly, strings.to_string(para), 10.2, .Regular, content_w(ly), COLOR_INK)
	}
}

@(private)
layout_struct :: proc(ly: ^Layouter, n: Node) {
	parts := strings.fields(n.args, context.temp_allocator)
	name := parts[0] if len(parts) > 0 else "Struct"
	meta := strings.join(parts[1:], "  ", context.temp_allocator) if len(parts) > 1 else ""

	Row :: struct {
		field, ty, off: string,
	}
	rows: [dynamic]Row
	defer delete(rows)
	body := plain_text(n.children[:], context.temp_allocator)
	for raw_line in strings.split_lines_iterator(&body) {
		line := strings.trim_space(raw_line)
		if line == "" || strings.has_prefix(line, "//") {
			continue
		}
		colon := strings.index_byte(line, ':')
		at := strings.index_byte(line, '@')
		if colon >= 0 && at > colon {
			append(&rows, Row{
				field = strings.trim_space(line[:colon]),
				ty    = strings.trim_space(line[colon + 1:at]),
				off   = strings.trim_space(line[at + 1:]),
			})
		}
	}

	row_h: f32 = 18
	total_h := row_h * f32(len(rows) + 1) + 6
	ensure_space(ly, total_h)

	x := content_x(ly)
	w := content_w(ly)
	c1 := w * 0.42
	c2 := w * 0.36
	y := ly.cursor_y

	// Header row
	emit_rect(ly, x, y, w, row_h, true, COLOR_HEADER_BG, true, COLOR_RULE, 0.5)
	hdr := fmt.tprintf("struct %s", name) if meta == "" else fmt.tprintf("struct %s (%s)", name, meta)
	emit_text(ly, x + 6, y + 12.5, 9.0, .Bold, COLOR_INK, hdr)
	emit_text(ly, x + c1 + 6, y + 12.5, 9.0, .Bold, COLOR_INK, "Type")
	emit_text(ly, x + c1 + c2 + 6, y + 12.5, 9.0, .Bold, COLOR_INK, "Offset")
	y += row_h

	for row in rows {
		emit_rect(ly, x, y, w, row_h, false, {}, true, COLOR_RULE, 0.4)
		emit_text(ly, x + 6, y + 12.5, 9.0, .Mono, COLOR_INK, row.field)
		emit_text(ly, x + c1 + 6, y + 12.5, 9.0, .Mono, COLOR_ACCENT, row.ty)
		emit_text(ly, x + c1 + c2 + 6, y + 12.5, 9.0, .Mono, COLOR_MUTED, fmt.tprintf("+%s B", row.off))
		y += row_h
	}
	ly.cursor_y = y + 8
}

@(private)
layout_code_box :: proc(ly: ^Layouter, header: string, raw_body: string) {
	lines: [dynamic]string
	defer delete(lines)
	if header != "" {
		append(&lines, header)
	}
	rest := strings.trim(raw_body, "\r\n")
	for line in strings.split_lines_iterator(&rest) {
		append(&lines, line)
	}
	line_h: f32 = 13.0
	box_h := f32(len(lines)) * line_h + 12
	ensure_space(ly, box_h + 6)
	x := content_x(ly)
	w := content_w(ly)
	y := ly.cursor_y
	emit_rect(ly, x, y, w, box_h, true, COLOR_TINT, true, COLOR_RULE, 0.5)
	ty := y + 15
	for line, idx in lines {
		col := COLOR_ACCENT if (header != "" && idx == 0) else COLOR_INK
		emit_text(ly, x + 8, ty, 8.8, .Mono, col, line)
		ty += line_h
	}
	ly.cursor_y = y + box_h + 8
}

@(private)
layout_pic :: proc(ly: ^Layouter, raw: string) {
	Edge :: struct {
		lhs, rhs, label: string,
	}
	edges: [dynamic]Edge
	defer delete(edges)
	rest := strings.trim_space(raw)
	for line in strings.split_lines_iterator(&rest) {
		t := strings.trim_space(line)
		if t == "" || strings.has_prefix(t, "//") {
			continue
		}
		if arrow := strings.index(t, "->"); arrow >= 0 {
			lhs := strings.trim_space(t[:arrow])
			rhs_all := strings.trim_space(t[arrow + 2:])
			label := ""
			rhs := rhs_all
			if colon := strings.index_byte(rhs_all, ':'); colon >= 0 {
				rhs = strings.trim_space(rhs_all[:colon])
				label = strings.trim_space(rhs_all[colon + 1:])
			}
			append(&edges, Edge{lhs = lhs, rhs = rhs, label = label})
		}
	}
	if len(edges) == 0 {
		return
	}

	row_h: f32 = 28
	box_h := f32(len(edges)) * row_h + 14
	ensure_space(ly, box_h + 8)

	x := content_x(ly)
	w := content_w(ly)
	y := ly.cursor_y
	emit_rect(ly, x, y, w, box_h, true, COLOR_TINT, true, COLOR_RULE, 0.5)

	box_w := w * 0.30
	ry := y + 9
	for e in edges {
		lx := x + 10
		rx := x + w - 10 - box_w
		mid_y := ry + 10
		// Left box
		emit_rect(ly, lx, ry, box_w, 20, true, Color{1, 1, 1}, true, COLOR_ACCENT, 0.7)
		emit_text(ly, lx + 6, ry + 13.5, 8.5, .Bold, COLOR_INK, e.lhs)
		// Right box
		emit_rect(ly, rx, ry, box_w, 20, true, Color{1, 1, 1}, true, COLOR_ACCENT, 0.7)
		emit_text(ly, rx + 6, ry + 13.5, 8.5, .Bold, COLOR_INK, e.rhs)
		// Arrow line + arrowhead
		ax0 := lx + box_w + 3
		ax1 := rx - 3
		emit_line(ly, ax0, mid_y, ax1, mid_y, COLOR_ACCENT, 0.8)
		emit_line(ly, ax1 - 5, mid_y - 3, ax1, mid_y, COLOR_ACCENT, 0.8)
		emit_line(ly, ax1 - 5, mid_y + 3, ax1, mid_y, COLOR_ACCENT, 0.8)
		if e.label != "" {
			lw := measure_text(ly.metrics, e.label, 7.8, .Regular)
			emit_text(ly, (ax0 + ax1 - lw) * 0.5, mid_y - 3.5, 7.8, .Regular, COLOR_MUTED, e.label)
		}
		ry += row_h
	}
	ly.cursor_y = y + box_h + 10
}

@(private)
layout_nodes :: proc(ly: ^Layouter, nodes: []Node) {
	for n in nodes {
		if n.kind == .Text {
			layout_prose(ly, n.text)
			continue
		}
		switch n.name {
		case "title":
			t := strings.trim_space(plain_text(n.children[:], context.temp_allocator))
			ensure_space(ly, 42)
			tw := measure_text(ly.metrics, t, 19.0, .Bold)
			cx := content_x(ly) + max(f32(0), (content_w(ly) - tw) * 0.5)
			emit_text(ly, cx, ly.cursor_y + 20, 19.0, .Bold, COLOR_INK, t)
			ly.cursor_y += 28
			emit_line(ly, content_x(ly), ly.cursor_y, content_x(ly) + content_w(ly), ly.cursor_y, COLOR_ACCENT, 1.0)
			ly.cursor_y += 14
		case "section":
			heading := strings.trim_space(n.args)
			ensure_space(ly, 70)
			ly.cursor_y += 8
			emit_text(ly, content_x(ly), ly.cursor_y + 13.5, 13.5, .Bold, COLOR_INK, heading)
			ly.cursor_y += 18
			emit_line(ly, content_x(ly), ly.cursor_y, content_x(ly) + content_w(ly), ly.cursor_y, COLOR_RULE, 0.5)
			ly.cursor_y += 8
			layout_nodes(ly, n.children[:])
		case "def":
			layout_nodes(ly, n.children[:])
		case "transcluded":
			id := strings.trim_space(n.args)
			ensure_space(ly, 34)
			start_page := len(ly.layout.pages) - 1
			start_y := ly.cursor_y
			ly.indent_x += 12
			emit_text(ly, content_x(ly), ly.cursor_y + 8.5, 8.0, .Mono, COLOR_ACCENT, fmt.tprintf("Transcluded from %s", id))
			ly.cursor_y += 13
			layout_nodes(ly, n.children[:])
			ly.indent_x -= 12
			// Draw vertical accent bar if it stayed on one page
			if len(ly.layout.pages) - 1 == start_page {
				bar_x := content_x(ly) + 3
				emit_line(ly, bar_x, start_y, bar_x, ly.cursor_y - 4, COLOR_ACCENT, 1.8)
			}
			ly.cursor_y += 4
		case "struct":
			layout_struct(ly, n)
		case "bitflags":
			hdr := fmt.tprintf("bitflags %s", strings.trim_space(n.args))
			layout_code_box(ly, hdr, plain_text(n.children[:], context.temp_allocator))
		case "code":
			layout_code_box(ly, strings.trim_space(n.args), plain_text(n.children[:], context.temp_allocator))
		case "fn":
			sig := strings.trim_space(n.args)
			doc := strings.trim_space(plain_text(n.children[:], context.temp_allocator))
			ensure_space(ly, 30)
			emit_text(ly, content_x(ly), ly.cursor_y + 10, 9.4, .Mono, COLOR_ACCENT, sig)
			ly.cursor_y += 14
			if doc != "" {
				ly.indent_x += 10
				wrap_paragraph(ly, doc, 9.8, .Regular, content_w(ly), COLOR_INK)
				ly.indent_x -= 10
			}
		case "pic":
			layout_pic(ly, plain_text(n.children[:], context.temp_allocator))
		case "source":
			ensure_space(ly, 60)
			label := strings.trim_space(plain_text(n.children[:], context.temp_allocator))
			wrap_paragraph(ly, label, 10.2, .Bold, content_w(ly), COLOR_INK)
			wrap_paragraph(ly, n.args, 8.8, .Regular, content_w(ly), COLOR_ACCENT)
		case "note":
			msg := fmt.tprintf("Note: %s", strings.trim_space(plain_text(n.children[:], context.temp_allocator)))
			ly.indent_x += 8
			wrap_paragraph(ly, msg, 9.5, .Regular, content_w(ly), COLOR_MUTED)
			ly.indent_x -= 8
		case:
			layout_nodes(ly, n.children[:])
		}
	}
}

layout_document :: proc(r: ^Resolved, metrics: ^Font_Metrics = nil) -> Document_Layout {
	ly := Layouter{
		metrics    = metrics,
		page_w     = 612, // US Letter 8.5 x 11 in (pt)
		page_h     = 792,
		margin_x   = 60,
		margin_top = 56,
		margin_bot = 56,
	}
	new_page(&ly)
	layout_nodes(&ly, r.nodes[:])

	// Footer page numbers
	total := len(ly.layout.pages)
	for &p, idx in ly.layout.pages {
		label := fmt.tprintf("%d / %d", idx + 1, total)
		lw := measure_text(metrics, label, 8.5, .Regular)
		append(&p.ops, Draw_Op{
			kind  = .Text,
			x     = (p.width - lw) * 0.5,
			y     = p.height - 30,
			size  = 8.5,
			style = .Regular,
			color = COLOR_MUTED,
			text  = strings.clone(label),
		})
	}
	return ly.layout
}
