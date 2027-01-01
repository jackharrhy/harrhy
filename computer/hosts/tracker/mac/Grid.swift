import AppKit

private func color(_ v: UInt32) -> NSColor {
  NSColor(
    srgbRed: CGFloat(v & 255) / 255, green: CGFloat(v >> 8 & 255) / 255,
    blue: CGFloat(v >> 16 & 255) / 255, alpha: 1)
}
// Resolve chrome, scopes and tracker cells from the same libstitch palette.
struct PatternColors {
  let paper, header, ink, dim, divider, focus, playhead: NSColor
  init() {
    var style = st_grid_style()
    st_palette(&style)
    paper = color(style.paper)
    header = color(style.header)
    ink = color(style.ink)
    dim = color(style.dim)
    divider = color(style.divider)
    focus = color(style.focus)
    playhead = color(style.playhead)
  }
}
let palette = PatternColors()

private let emit: st_emit = { _, x, y, w, h, ink, str, n in
  if w > 0 {
    color(ink).setFill()
    NSRect(x: Int(x), y: Int(y), width: Int(w), height: Int(h)).fill()
  } else if let str {
    let text = NSString(bytes: str, length: Int(n), encoding: String.Encoding.utf8.rawValue)!
    let style: [NSAttributedString.Key: Any] = [
      .font: NSFont.monospacedSystemFont(ofSize: 13, weight: .medium), .foregroundColor: color(ink),
    ]
    let size = text.size(withAttributes: style)
    text.draw(
      at: NSPoint(x: round(CGFloat(x) - size.width / 2), y: round(CGFloat(y) - size.height / 2)),
      withAttributes: style)
  }
}
final class Grid: NSView {
  unowned let editor: Editor
  init(_ e: Editor) {
    editor = e
    super.init(frame: .zero)
  }
  required init?(coder: NSCoder) { fatalError() }
  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { true }
  var model: Project { editor.model }
  var cols: Int32 { max(1, Int32(bounds.width - 48) / (model.sampled ? 117 : 134)) }
  var lines: Int32 { max(1, Int32(bounds.height - 36) / 24) }
  override func draw(_ dirtyRect: NSRect) {
    st_draw(model.raw, &model.view, Int32(bounds.width), Int32(bounds.height), nil, emit)
  }
  func clampBank() {
    model.view.bank = max(0, min(model.view.bank, model.view.lanes - cols))
  }
  func reveal() {
    let v = model.view
    model.view.bank = max(0, min(v.lanes - cols, max(v.lane - cols + 1, min(v.bank, v.lane))))
    model.view.first = max(0, min(v.rows - lines, max(v.row - lines + 1, min(v.first, v.row))))
    editor.sync()
  }
  override func mouseDown(with event: NSEvent) {
    window?.makeFirstResponder(self)
    _ = st_type(model.raw, &model.view, 0)
    let pt = convert(event.locationInWindow, from: nil)
    if st_point(
      model.raw, &model.view, Int32(bounds.width), Int32(bounds.height), Int32(pt.x), Int32(pt.y))
      != 0
    {
      if event.clickCount == 2 { edit(-1, move: false) }
      editor.sync()
    }
  }
  override func scrollWheel(with event: NSEvent) {
    let dx = event.scrollingDeltaX
    let dy = event.scrollingDeltaY
    if abs(dx) > abs(dy) {
      model.view.bank = max(0, min(model.view.lanes - cols, model.view.bank + (dx > 0 ? -1 : 1)))
    } else if dy != 0 {
      model.view.first = max(0, min(model.view.rows - lines, model.view.first + (dy > 0 ? -1 : 1)))
    }
    if !model.attached { editor.scopes.needsDisplay = true }
    needsDisplay = true
  }
  func edit(_ key: Int32, move: Bool = true) {
    guard editor.canEdit else { return }
    let old = model.bytes
    _ = st_edit(model.raw, &model.view, key)
    editor.file.snapshot(old, name: "Edit Cell")
    if move { model.view.row = (model.view.row + 1) % model.view.rows }
    reveal()
  }
  override func keyDown(with event: NSEvent) {
    if [49, 51, 117, 36, 123, 124, 125, 126, 48, 53].contains(event.keyCode) {
      _ = st_type(model.raw, &model.view, 0)
    }
    switch event.keyCode {
    case 53:
      editor.sync()
      return
    case 49: editor.toggle()
    case 51, 117: edit(-3)
    case 36: edit(-2)
    case 123: model.view.lane = max(0, model.view.lane - 1)
    case 124: model.view.lane = min(model.view.lanes - 1, model.view.lane + 1)
    case 125: model.view.row = min(model.view.rows - 1, model.view.row + 1)
    case 126: model.view.row = max(0, model.view.row - 1)
    case 48: model.view.field = (model.view.field + 1) % (model.sampled ? 5 : 3)
    default:
      guard let ch = event.charactersIgnoringModifiers?.lowercased().first else { return }
      guard let ascii = ch.asciiValue else { return }
      let value = st_type(model.raw, &model.view, Int32(ascii))
      if value == -5 {
        editor.foot.stringValue = "Enter the second hex digit"
        return
      }
      if value == -4 {
        super.keyDown(with: event)
        return
      }
      edit(value, move: value != -1)
    }
    reveal()
  }
}
