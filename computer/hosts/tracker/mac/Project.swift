import AVFAudio
import AppKit

final class Project {
  let raw: OpaquePointer
  var view = st_view()
  var changed: (() -> Void)?
  var playing = false
  let attached: Bool
  var sampled: Bool { st_sampled(raw) != 0 }
  private var engine: AVAudioEngine?
  init(data: Data?, attached: Bool = false) throws {
    self.attached = attached
    let handle: OpaquePointer?
    if let data {
      guard !data.isEmpty, data.count <= 16 << 20 else { throw CocoaError(.fileReadCorruptFile) }
      handle = data.withUnsafeBytes {
        let ptr = $0.bindMemory(to: UInt8.self).baseAddress
        return attached ? st_open_view(ptr, UInt32(data.count)) : st_open(ptr, UInt32(data.count))
      }
    } else {
      guard !attached else { throw CocoaError(.fileReadCorruptFile) }
      handle = st_open(nil, 0)
    }
    guard let handle else { throw CocoaError(.fileReadCorruptFile) }
    raw = handle
    view.octave = 4
    refresh()
  }
  func refresh() { st_info(raw, &view) }
  var bytes: Data {
    let n = st_data(raw, nil, 0)
    var data = Data(count: Int(n))
    data.withUnsafeMutableBytes { b in _ = st_data(raw, b.bindMemory(to: UInt8.self).baseAddress, n)
    }
    return data
  }
  func replace(_ data: Data) {
    guard !data.isEmpty, data.count <= 16 << 20 else { return }
    let ok = data.withUnsafeBytes {
      st_replace(raw, $0.bindMemory(to: UInt8.self).baseAddress, UInt32(data.count))
    }
    if ok != 0 {
      refresh()
      changed?()
    }
  }
  func play(muted: Bool = false) throws {
    guard !attached else { throw CocoaError(.featureUnsupported) }
    if engine == nil {
      let device = AVAudioEngine()
      let format = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 2)!
      let address = UInt(bitPattern: raw)
      let node = AVAudioSourceNode(format: format) { _, _, n, buffers in
        let out = UnsafeMutableAudioBufferListPointer(buffers)
        guard out.count == 2 else { return -50 }
        st_planar(
          OpaquePointer(bitPattern: address), out[0].mData!.assumingMemoryBound(to: Float.self),
          out[1].mData!.assumingMemoryBound(to: Float.self), n)
        return noErr
      }
      device.attach(node)
      if #available(macOS 27, *) {
        try device.connectNode(node, to: device.mainMixerNode, format: format)
      } else {
        device.connect(node, to: device.mainMixerNode, format: format)
      }
      device.mainMixerNode.outputVolume = muted ? 0 : 0.65
      engine = device
    }
    try engine?.start()
    playing = true
    st_play(raw, 1)
  }
  func stop(rewind: Bool = false) {
    guard !attached else { return }
    st_play(raw, 0)
    engine?.stop()
    if rewind { st_rewind(raw) }
    playing = false
  }
  deinit {
    stop()
    engine = nil
    st_close(raw)
  }
}

final class ScoreFile: NSDocument {
  var project: Project!
  var room: Workshop?
  override init() {
    super.init()
    project = try! Project(data: nil)
    hasUndoManager = true
  }
  init(workshop: Workshop) {
    super.init()
    room = workshop
    hasUndoManager = true
  }
  override func read(from data: Data, ofType typeName: String) throws {
    project = try Project(data: data, attached: room != nil || project?.attached == true)
  }
  override func data(ofType typeName: String) throws -> Data {
    guard (typeName == "FastTracker XM") == project.sampled else {
      throw CocoaError(.fileWriteNoPermission)
    }
    return project.bytes
  }
  override func makeWindowControllers() {
    let editor = Editor(file: self)
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1230, height: 774),
      styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false
    )
    window.contentMinSize = NSSize(width: 974, height: 510)
    window.contentView = editor
    window.center()
    window.makeFirstResponder(editor.grid)
    addWindowController(NSWindowController(window: window))
  }
  override func close() {
    room = nil
    project?.stop()
    super.close()
  }
  func snapshot(_ before: Data, name: String) {
    let after = project.bytes
    if after == before { return }
    if let room {
      let fields = FieldEdit.changes(before, after)
      undoManager?.registerUndo(withTarget: self) { doc in
        let current = doc.project.bytes
        var next = current
        for field in fields where field.index < current.count && current[field.index] == field.new {
          next[field.index] = field.old
        }
        doc.project.replace(next)
        doc.snapshot(current, name: name)
      }
      undoManager?.setActionName(name)
      project.changed?()
      room.submit()
      return
    }
    // Undo stores a replacement range. Large instrument/sample tails stay out
    // of the history even when the compressed pattern changes length.
    var first = 0
    var common = 0
    before.withUnsafeBytes { (x: UnsafeRawBufferPointer) in
      after.withUnsafeBytes { (y: UnsafeRawBufferPointer) in
        let limit = min(x.count, y.count)
        while first < limit && x[first] == y[first] { first += 1 }
        while common < limit - first && x[x.count - common - 1] == y[y.count - common - 1] {
          common += 1
        }
      }
    }
    let range = first..<(after.count - common)
    let original = before.subdata(in: first..<(before.count - common))
    undoManager?.registerUndo(withTarget: self) { doc in
      let current = doc.project.bytes
      guard range.upperBound <= current.count else { return }
      var restored = current
      restored.replaceSubrange(range, with: original)
      doc.project.replace(restored)
      doc.snapshot(current, name: name)
    }
    undoManager?.setActionName(name)
    project.changed?()
  }
}
