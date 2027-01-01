import AppKit

private let sky = NSColor(srgbRed: 0.53, green: 0.77, blue: 1, alpha: 1)
private let amber = NSColor(srgbRed: 1, green: 0.76, blue: 0.49, alpha: 1)
private let paper = NSColor(srgbRed: 0.085, green: 0.091, blue: 0.10, alpha: 1)

private func caption(_ s: String, _ x: CGFloat, _ y: CGFloat, _ color: NSColor) {
  (s as NSString).draw(
    at: NSPoint(x: x, y: y),
    withAttributes: [
      .font: NSFont.monospacedSystemFont(ofSize: 11, weight: .medium), .foregroundColor: color,
    ])
}
private func scope(
  _ data: [Float], _ start: Int, _ step: Int, _ count: Int, _ frame: NSRect, _ color: NSColor
) {
  let dx = frame.width / CGFloat(count)
  let r = frame.height * 0.46
  let path = NSBezierPath()
  for i in 0..<count {
    let j = start + i * step
    path.appendRect(
      NSRect(
        x: frame.minX + CGFloat(i) * dx, y: frame.midY + CGFloat(data[j]) * r,
        width: dx + 0.1, height: max(1, CGFloat(data[j + 1] - data[j]) * r)))
  }
  color.setFill()
  path.fill()
}

final class OrderStrip: NSView {
  unowned let editor: Editor
  init(_ e: Editor) {
    editor = e
    super.init(frame: .zero)
  }
  required init?(coder: NSCoder) { fatalError() }
  var pitch: CGFloat { max(26, min(55, (bounds.width - 48) / CGFloat(editor.model.view.orders))) }
  var count: Int { min(Int(editor.model.view.orders), max(1, Int((bounds.width - 48) / pitch))) }
  var offset: Int {
    max(0, min(Int(editor.model.view.orders) - count, Int(editor.model.view.order) - count / 2))
  }
  override func draw(_ dirtyRect: NSRect) {
    let p = editor.model
    paper.setFill()
    bounds.fill()
    caption("SEQ", 12, 10, .secondaryLabelColor)
    for i in 0..<count {
      let order = Int32(offset + i)
      let x = CGFloat(i) * pitch + 48
      let current = order == p.view.order
      (current ? mint : NSColor.white.withAlphaComponent(i % 4 == 0 ? 0.11 : 0.055)).setFill()
      NSRect(x: x, y: 5, width: pitch - 2, height: 24).fill()
      caption(
        String(format: "%02X", st_order(p.raw, order)), x + pitch / 2 - 8, 10,
        current ? paper : .labelColor)
    }
  }
  override func mouseDown(with e: NSEvent) {
    let p = editor.model
    let x = convert(e.locationInWindow, from: nil).x - 48
    guard x >= 0, x < CGFloat(count) * pitch, !p.playing else { return }
    p.view.order = Int32(offset + Int(x / pitch))
    if p.sampled { _ = st_cue(p.raw, p.view.order) }
    p.view.row = 0
    p.view.first = 0
    editor.sync()
    window?.makeFirstResponder(editor.grid)
  }
}

final class Channels: NSView {
  unowned let editor: Editor
  private var muted: UInt32 = 0, solo: UInt32 = 0
  var mask: UInt32 { solo == 0 ? muted : ~solo }
  init(_ e: Editor) {
    editor = e
    super.init(frame: .zero)
    toolTip = "Click to mute a channel. Option-click to solo."
  }
  required init?(coder: NSCoder) { fatalError() }
  var count: Int {
    min(Int(editor.grid.cols), Int(editor.model.view.lanes - editor.model.view.bank))
  }
  var pitch: CGFloat { floor((bounds.width - 48) / CGFloat(max(count, 1))) }
  override func mouseDown(with e: NSEvent) {
    let x = convert(e.locationInWindow, from: nil).x - 48
    guard x >= 0, x < CGFloat(count) * pitch else { return }
    let bit: UInt32 = 1 << (Int(x / pitch) + Int(editor.model.view.bank))
    if e.modifierFlags.contains(.option) {
      solo = solo == bit ? 0 : bit
    } else {
      muted ^= bit
      solo = 0
    }
    st_mute(editor.model.raw, mask)
    needsDisplay = true
  }
  override func draw(_ dirtyRect: NSRect) {
    paper.setFill()
    bounds.fill()
    let p = editor.model
    var data = [Float](repeating: 0, count: 1024)
    st_scope_begin(p.raw)
    caption("CH", 15, 17, .secondaryLabelColor)
    for i in 0..<count {
      let lane = p.view.bank + Int32(i)
      let x = 48 + pitch * CGFloat(i)
      let w = pitch - 12
      let off = mask & (1 << lane) != 0
      let color: NSColor = off ? .disabledControlTextColor : (lane == p.view.lane ? amber : mint)
      let n = min(512, max(1, Int(w)))
      NSColor.white.withAlphaComponent(0.10).setFill()
      NSRect(x: x + 6, y: bounds.midY, width: w, height: 1).fill()
      if st_scope(p.raw, lane, &data, Int32(n)) > 0 {
        scope(data, 0, 2, n, NSRect(x: x + 6, y: 1, width: w, height: bounds.height - 2), color)
      }
      if off || solo != 0 { caption(off ? "M" : "S", x + 4, 28, color) }
    }
  }
}

final class Output: NSView {
  unowned let editor: Editor
  var data = [Float](repeating: 0, count: 64 + 2048 * 4)
  init(_ e: Editor) {
    editor = e
    super.init(frame: .zero)
  }
  required init?(coder: NSCoder) { fatalError() }
  override func draw(_ dirtyRect: NSRect) {
    let w = floor(bounds.width / 2)
    let n = min(2048, max(1, Int(w) - 32))
    paper.setFill()
    bounds.fill()
    if editor.modes.selectedSegment == 1 {
      drawSample()
      return
    }
    if editor.modes.selectedSegment == 2 {
      drawPatch()
      return
    }
    guard st_monitor(editor.model.raw, &data, Int32(n)) > 0 else { return }
    for ch in 0..<2 {
      let y: CGFloat = ch == 0 ? 53 : 10
      let color = ch == 0 ? sky : mint
      caption(ch == 0 ? "L" : "R", 9, y + 12, color)
      scope(data, 64 + 2 * ch, 4, n, NSRect(x: 26, y: y, width: w - 32, height: 38), color)
    }
    let dx = (bounds.width - w - 38) / 64
    for i in 0..<64 {
      let h = max(1, CGFloat(data[i]) * 76)
      sky.withAlphaComponent(0.60).setFill()
      NSRect(x: w + 20 + CGFloat(i) * dx, y: 10, width: dx - 2, height: h).fill()
      mint.setFill()
      NSRect(x: w + 20 + CGFloat(i) * dx, y: 10 + h, width: dx - 2, height: 2).fill()
    }
    caption("STEREO", 12, 98, .secondaryLabelColor)
    caption("SPECTRUM     23 Hz – 24 kHz", w + 20, 98, .secondaryLabelColor)
  }
}

extension Output {
  func drawSample() {
    let p = editor.model
    var meta = [Int32](repeating: 0, count: 5)
    let w = bounds.width * 0.70
    let key = min(95, p.view.octave * 12)
    let n = Int(st_sample(p.raw, p.view.instrument, key, &data, min(4096, Int32(w) - 32), &meta))
    guard n > 0 else {
      caption("No sample mapped to this octave", 12, 60, .secondaryLabelColor)
      return
    }
    let name = ["One shot", "Forward loop", "Ping-pong loop"][Int(meta[3])]
    caption("C\(key/12)     \(meta[0]) frames     \(name)", 16, 98, sky)
    if meta[3] > 0 {
      let a = 16 + CGFloat(meta[1]) * (w - 32) / CGFloat(meta[0])
      let b = 16 + CGFloat(meta[2]) * (w - 32) / CGFloat(meta[0])
      mint.withAlphaComponent(0.10).setFill()
      NSRect(x: a, y: 10, width: b - a, height: 80).fill()
      mint.setFill()
      for x in [a, b] { NSRect(x: x, y: 10, width: 1, height: 80).fill() }
    }
    scope(data, 0, 2, n, NSRect(x: 16, y: 10, width: w - 32, height: 80), sky)
    let count = Int(meta[4])
    caption(count == 0 ? "VOLUME     No envelope" : "VOLUME     \(count) points", w + 16, 98, mint)
    guard count > 0 else { return }
    let duration = max(1, CGFloat(data[2 * (n + count - 1)]))
    let path = NSBezierPath()
    mint.set()
    for i in 0..<count {
      let at = 2 * (n + i)
      let pt = NSPoint(
        x: w + 16 + CGFloat(data[at]) * (bounds.width - w - 32) / duration,
        y: 14 + CGFloat(data[at + 1]) * 72)
      if i == 0 { path.move(to: pt) } else { path.line(to: pt) }
      NSBezierPath(ovalIn: NSRect(x: pt.x - 2, y: pt.y - 2, width: 4, height: 4)).fill()
    }
    path.stroke()
  }
  func drawPatch() {
    var nodes: [(String, UInt32)] = []
    var bytes = [UInt8](repeating: 0, count: 64)
    var inputs: UInt32 = 0
    while true {
      let size = Int(st_node(editor.model.raw, Int32(nodes.count), &bytes, 64, &inputs))
      if size == 0 { break }
      nodes.append((String(decoding: bytes.prefix(size), as: UTF8.self), inputs))
    }
    var depth = [Int](repeating: 0, count: nodes.count)
    for _ in nodes.indices {
      for i in nodes.indices {
        for j in nodes.indices where nodes[i].1 & (1 << j) != 0 {
          depth[i] = max(depth[i], depth[j] + 1)
        }
      }
    }
    let width = (bounds.width - 24) / CGFloat((depth.max() ?? 0) + 1)
    let block = min(124, width * 0.83)
    let points = nodes.indices.map { i -> NSPoint in
      let col = depth[i]
      let peers = nodes.indices.filter { depth[$0] == col }
      return NSPoint(
        x: 12 + width * (CGFloat(col) + 0.5),
        y: bounds.midY + (CGFloat(peers.firstIndex(of: i)!) - CGFloat(peers.count - 1) / 2) * 32)
    }
    for i in nodes.indices {
      let pt = points[i]
      for j in nodes.indices where nodes[i].1 & (1 << j) != 0 {
        let cable = NSBezierPath()
        let a = points[j]
        cable.move(to: a)
        cable.curve(
          to: pt, controlPoint1: NSPoint(x: pt.x, y: a.y), controlPoint2: NSPoint(x: a.x, y: pt.y))
        sky.setStroke()
        cable.stroke()
      }
    }
    for (name, pt) in zip(nodes.map({ $0.0 }), points) {
      let rect = NSRect(x: pt.x - block / 2, y: pt.y - 12, width: block, height: 24)
      NSColor(white: 0.18, alpha: 1).setFill()
      rect.fill()
      caption(name, pt.x - CGFloat(name.count) * 3.3, pt.y - 7, mint)
    }
  }
}
