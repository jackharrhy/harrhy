/*
 * fb_docs_fmt.h - Canonical Pre-Compiled Document Binary Formats (FDI1 & FDD1)
 *
 * Shared contract between offline compiler (`core/crates/footbag-docs`) and the
 * freestanding C89 reader cartridge (`carts/docs/main.c`).
 * Zero runtime Markdown parsing; all offsets and counts are little-endian u32.
 */
#ifndef FB_DOCS_FMT_H
#define FB_DOCS_FMT_H

#include "fb_bytes.h"

#define FB_DOCS_IDX_MAGIC   0x31494446U /* "FDI1" */
#define FB_DOCS_DOC_MAGIC   0x31444446U /* "FDD1" */
#define FB_DOCS_FMT_VERSION 1U

#define FB_DOCS_IDX_HDR_BYTES   16U /* [magic, version, doc_count, strings_bytes] */
#define FB_DOCS_IDX_ENTRY_BYTES 40U /* [section, slug_off, slug_len, title_off, title_len, badge_off, badge_len, path_off, path_len, flags] */

#define FB_DOCS_DOC_HDR_BYTES   32U /* [magic, version, block_count, span_count, toc_count, text_bytes, title_off, title_len] */
#define FB_DOCS_BLK_BYTES       24U /* [kind, a, b, meta, aux0, aux1] */
#define FB_DOCS_SPAN_BYTES      16U /* [style, text_off, text_len, target_doc] */
#define FB_DOCS_TOC_BYTES       16U /* [level, block_idx, text_off, text_len] */

/* Navigation rail sections (ordered top-to-bottom) */
#define FB_DOCS_SEC_MANUAL      0U
#define FB_DOCS_SEC_DECISIONS   1U
#define FB_DOCS_SEC_RFDS        2U
#define FB_DOCS_SEC_STANDARDS   3U
#define FB_DOCS_SEC_NOTES       4U
#define FB_DOCS_SEC_PRINTS      5U
#define FB_DOCS_SEC_COUNT       6U

/* Entry flags in FDI1 */
#define FB_DOCS_FLAG_HAS_REVIEWS 1U
#define FB_DOCS_FLAG_PRINT_SHEET 2U

/* Pre-compiled document block kinds in FDD1 */
#define FB_DOCS_BLK_H1           0U /* a=text_off, b=text_len */
#define FB_DOCS_BLK_H2           1U /* a=text_off, b=text_len */
#define FB_DOCS_BLK_H3           2U /* a=text_off, b=text_len */
#define FB_DOCS_BLK_PARA         3U /* a=first_span, b=span_count */
#define FB_DOCS_BLK_BULLET       4U /* a=first_span, b=span_count, meta=indent_level */
#define FB_DOCS_BLK_CODE         5U /* a=text_off, b=text_len, meta=line_count */
#define FB_DOCS_BLK_TABLE_ROW    6U /* a=first_span, b=col_count, meta=is_header */
#define FB_DOCS_BLK_FIGURE       7U /* a=print_id_off, b=print_id_len, aux0=w_mm_x10, aux1=h_mm_x10, meta=first_span (span0=caption, span1=preset_id) */
#define FB_DOCS_BLK_DRAWER_START 8U /* a=title_off, b=title_len, meta=verdict (0=note,1=approve,2=changes), aux0=child_block_count */
#define FB_DOCS_BLK_RULE         9U /* horizontal hairline */

/* Inline span styles in FDD1 */
#define FB_DOCS_SPAN_PLAIN 0U
#define FB_DOCS_SPAN_BOLD  1U
#define FB_DOCS_SPAN_CODE  2U
#define FB_DOCS_SPAN_LINK  3U /* target_doc = target doc index in FDI1, or 0xFFFFFFFF if external */

#define FB_DOCS_TARGET_EXTERNAL 0xFFFFFFFFU

/* Drawer verdicts */
#define FB_DOCS_VERDICT_NOTE    0U
#define FB_DOCS_VERDICT_APPROVE 1U
#define FB_DOCS_VERDICT_CHANGES 2U

#endif /* FB_DOCS_FMT_H */
