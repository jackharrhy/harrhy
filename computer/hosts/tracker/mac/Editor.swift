import AppKit

func label(_ text: String, _ size: CGFloat = 12, _ weight: NSFont.Weight = .medium) -> NSTextField {
  let a = NSTextField(labelWithString: text)
  a.font = .systemFont(ofSize: size, weight: weight)
  return a
}
func put(_ parent: NSView, _ view: NSView, _ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) {
  view.frame = NSRect(x: x, y: y, width: w, height: h)
  if view.superview !== parent { parent.addSubview(view) }
}
final class Envelope: NSView {
  weak var editor: Editor?
  var before: Data?
  override func draw(_ rect: NSRect) {
    guard let p = editor?.model else { return }
    for i: Int32 in 0..<16 {
      let level = st_macro(p.raw, p.view.instrument, i, -1)
      if level < 0 { break }
      let w = bounds.width / 16
      for v in 0..<16 {
        (v <= level
          ? (v == level ? palette.playhead : palette.focus) : palette.divider)
          .setFill()
        NSRect(x: CGFloat(i) * w, y: CGFloat(v) * 6, width: w - 2, height: 5).fill()
      }
    }
  }
  override func mouseDown(with e: NSEvent) {
    guard editor?.canEdit == true else { return }
    before = editor?.model.bytes
    mouseDragged(with: e)
  }
  override func mouseDragged(with e: NSEvent) {
    guard let p = editor?.model, editor?.canEdit == true else { return }
    let pt = convert(e.locationInWindow, from: nil)
    _ = st_macro(
      p.raw, p.view.instrument, Int32(16 * pt.x / bounds.width), min(15, max(0, Int32(pt.y / 6))))
    needsDisplay = true
  }
  override func mouseUp(with e: NSEvent) {
    if let before { editor?.file.snapshot(before, name: "Draw Volume") }
    before = nil
  }
}
final class Editor: NSView {
  unowned let file: ScoreFile
  let model: Project
  var canEdit: Bool { !model.attached || file.room != nil }
  lazy var grid = Grid(self)
  let play = NSButton(), stop = NSButton(), status = label("", 13), speed = label("", 12)
  let orders = NSPopUpButton(), inst = NSPopUpButton(), octave = NSPopUpButton()
  let tempo = NSStepper(), env = Envelope(), foot = label("")
  lazy var strip = OrderStrip(self)
  lazy var scopes = Channels(self)
  lazy var output = Output(self)
  private lazy var routes = NSTextView.scrollableTextView()
  private let clock = label("", 12)
  let detail = NSButton()
  let modes = NSSegmentedControl(
    labels: ["Output", "Sample", "Graph"], trackingMode: .selectOne, target: nil, action: nil)
  @objc func inspectMode() {
    output.needsDisplay = true
    window?.makeFirstResponder(grid)
  }
  let title = label("Pattern", 20, .bold)
  var timer: Timer?
  override var isFlipped: Bool { true }
  init(file: ScoreFile) {
    self.file = file
    model = file.project
    super.init(frame: NSRect(x: 0, y: 0, width: 1230, height: 774))
    wantsLayer = true
    layer?.backgroundColor = palette.header.cgColor
    model.changed = { [weak self] in self?.sync() }
    for (b, action, symbol) in [
      (play, #selector(toggle), "play.fill"), (stop, #selector(halt), "stop.fill"),
    ] {
      b.image = NSImage(systemSymbolName: symbol, accessibilityDescription: symbol)
      b.bezelStyle = .rounded
      b.target = self
      b.action = action
    }
    play.contentTintColor = palette.focus
    stop.contentTintColor = palette.playhead
    title.textColor = palette.ink
    speed.textColor = palette.dim
    title.font = .systemFont(ofSize: 16, weight: .bold)
    if model.sampled {
      title.stringValue = file.displayName
      title.lineBreakMode = .byTruncatingMiddle
    }
    if model.attached {
      title.stringValue = "Workshop"
      put(self, title, 14, 16, 232, 24)
      clock.textColor = palette.focus
      clock.font = .monospacedSystemFont(ofSize: 12, weight: .medium)
      let text = routes.documentView as! NSTextView
      text.isEditable = false
      text.textColor = palette.ink
      text.backgroundColor = palette.paper
      text.font = .monospacedSystemFont(ofSize: 12, weight: .medium)
      text.textContainerInset = NSSize(width: 10, height: 7)
    } else {
      put(self, title, 14, 16, 143, 24)
      put(self, stop, 154, 10, 42, 35)
      put(self, play, 196, 10, 42, 35)
    }
    status.font = .monospacedSystemFont(ofSize: 14, weight: .semibold)
    status.textColor = palette.playhead
    put(self, status, 254, 18, 94, 20)
    put(self, orders, 350, 11, 112, 31)
    put(self, speed, 474, 18, 125, 20)
    detail.image = NSImage(
      systemSymbolName: model.attached ? "point.3.connected.trianglepath.dotted" : "waveform",
      accessibilityDescription: model.attached ? "Toggle Workshop routes" : "Toggle monitor")
    detail.target = self
    detail.action = #selector(toggleMonitor)
    detail.bezelStyle = .rounded
    modes.target = self
    modes.action = #selector(inspectMode)
    modes.selectedSegment = 0
    modes.setEnabled(model.sampled, forSegment: 1)
    tempo.minValue = 1
    tempo.maxValue = 255
    tempo.target = self
    tempo.action = #selector(changeBpm)
    put(self, tempo, 572, 13, 20, 30)
    for picker in [orders, inst, octave] {
      picker.target = self
      picker.action = #selector(selectValue)
    }
    for i in 0..<(model.sampled ? 8 : 9) { octave.addItem(withTitle: "Octave  " + String(i)) }
    put(self, octave, 604, 11, 112, 31)
    env.editor = self
    foot.textColor = palette.dim

    if !model.sampled { put(self, env, 0, 0, 190, 96) }
    sync()
    if model.attached { return }
    timer = Timer.scheduledTimer(withTimeInterval: 1 / 30, repeats: true) { [weak self] _ in
      guard let self, self.model.playing else { return }
      self.scopes.needsDisplay = true
      if self.modes.selectedSegment == 0 { self.output.needsDisplay = true }
      let last = self.model.view.playing
      self.model.refresh()
      if self.model.view.playing != last { self.sync() }
    }
  }
  deinit { timer?.invalidate() }
  required init?(coder: NSCoder) { fatalError() }
  override func layout() {
    super.layout()
    let w = bounds.width
    let h = bounds.height
    put(self, inst, 722, 11, min(236, w - 788), 31)
    put(self, detail, w - 54, 10, 42, 35)
    put(self, strip, 0, 54, w, 34)
    let localScopes = model.sampled && !model.attached
    let top: CGFloat = localScopes ? 136 : 88
    if localScopes { put(self, scopes, 0, 88, w, 48) }
    let panel: NSView = model.attached ? routes : output
    put(self, grid, 0, top, w, h - top - (panel.isHidden ? 32 : 152))
    let extra: CGFloat = model.sampled ? 0 : 220
    put(self, panel, extra, h - 152, w - extra, 120)
    if !model.sampled { put(self, env, 12, h - 140, 196, 96) }
    grid.clampBank()
    let controls = max(230, modes.intrinsicContentSize.width)
    put(self, foot, 14, h - 24, w - controls - 30, 18)
    if model.attached {
      put(self, clock, w - controls - 11, h - 24, controls, 18)
    } else {
      put(self, modes, w - controls - 11, h - 30, controls, 28)
    }
  }
  func workshop(_ instance: String, tick: Int, graph: String?) {
    let tickText = "Room tick  " + String(tick)
    if clock.stringValue != tickText { clock.stringValue = tickText }
    guard let graph else { return }
    title.stringValue = "Workshop  " + instance
    (routes.documentView as? NSTextView)?.string = graph
  }
  func detached() {
    clock.stringValue = "Disconnected"
    title.stringValue = "Workshop"
    (routes.documentView as? NSTextView)?.string = ""
    file.undoManager?.removeAllActions()
    tempo.isEnabled = false
  }
  @objc func changeBpm() {
    guard canEdit else { return }
    let before = model.bytes
    _ = st_tempo(model.raw, tempo.intValue)
    file.snapshot(before, name: "Change Tempo")
  }
  @objc func selectValue() {
    if model.sampled && Int32(orders.indexOfSelectedItem) != model.view.order {
      if !model.attached { _ = st_cue(model.raw, Int32(orders.indexOfSelectedItem)) }
      model.view.first = 0
      model.view.row = 0
    }
    if orders.indexOfSelectedItem >= 0 { model.view.order = Int32(orders.indexOfSelectedItem) }
    model.view.instrument = Int32(inst.indexOfSelectedItem)
    model.view.octave = Int32(octave.indexOfSelectedItem)
    window?.makeFirstResponder(grid)
    sync()
  }
  @objc func toggleMonitor() {
    let panel: NSView = model.attached ? routes : output
    panel.isHidden.toggle()
    env.isHidden = panel.isHidden
    modes.isHidden = panel.isHidden
    needsLayout = true
    window?.makeFirstResponder(grid)
  }
  func sync() {
    model.refresh()
    let v = model.view
    for (picker, n, name, index) in [
      (orders, v.orders, "Order", v.order), (inst, v.instruments, "Instrument", v.instrument),
    ] {
      if picker.numberOfItems != Int(n) {
        picker.removeAllItems()
        for i in 0..<n {
          var value = String(format: "%@  %02X", name, i)
          if picker === inst && model.sampled {
            var text = [UInt8](repeating: 0, count: 12)
            let size = Int(st_name(model.raw, i, &text))
            value =
              String(format: "%02X   ", i + 1)
              + (size == 0 ? "Instrument" : String(decoding: text.prefix(size), as: UTF8.self))
          }
          picker.addItem(withTitle: value)
        }
      }
      picker.selectItem(at: Int(index))
    }
    octave.selectItem(at: Int(v.octave))
    speed.stringValue = v.bpm == 0 ? "Module clock" : String(v.bpm) + " BPM"
    tempo.intValue = v.bpm
    tempo.isHidden = v.bpm == 0
    let row = v.playing >= 0 ? v.playing : v.order * v.rows + v.row
    status.stringValue = String(format: "%02X  /  %02X", row / v.rows, row % v.rows)
    play.image = NSImage(
      systemSymbolName: model.playing ? "pause.fill" : "play.fill",
      accessibilityDescription: "Play or pause")
    foot.stringValue = "Note     Z–M for pitch     Return for note off"
    if model.sampled {
      orders.isEnabled = !model.playing
      tempo.isHidden = true
      speed.stringValue = String(format: "%d BPM   SPD %02d", v.bpm, st_speed(model.raw))
      foot.stringValue =
        [
          "Note     Z–M for pitch     Return for note off",
          String(format: "Instrument     01–%02X", v.instruments),
          "Volume     10–50 or command", "Effect     0–Z", "Parameter     00–FF",
        ][Int(v.field)]
      if v.playing >= 0 && grid.bounds.height > 36 {
        let current = v.playing % v.rows
        model.view.first = max(0, min(v.rows - grid.lines, current - grid.lines / 2))
      }
    }
    if !model.attached {
      output.needsDisplay = true
      scopes.needsDisplay = true
    }
    strip.needsDisplay = true
    env.needsDisplay = true
    grid.needsDisplay = true
  }
  @objc func toggle() {
    guard !model.attached else { return }
    do { if model.playing { model.stop() } else { try model.play() } } catch {
      NSApp.presentError(error)
    }
    sync()
  }
  @objc func halt() {
    guard !model.attached else { return }
    model.stop(rewind: true)
    if model.sampled {
      model.view.first = 0
      model.view.order = 0
      model.view.row = 0
    }
    sync()
  }
}
