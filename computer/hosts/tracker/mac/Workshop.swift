import AppKit

// The helper owns the authenticated transport. Only the initial document and
// changed fields cross this pipe. There is one outstanding transaction per tab.
private final class Participant {
  let child = Process()
  let input = Pipe(), output = Pipe()
  init(_ invite: URL) throws {
    guard let url = Bundle.main.url(forAuxiliaryExecutable: "participant") else {
      throw CocoaError(.executableNotLoadable)
    }
    child.executableURL = url
    child.arguments = ["document", invite.path]
    child.standardInput = input
    child.standardOutput = output
    try child.run()
  }
  func read(_ n: Int) throws -> Data {
    var bytes = Data()
    while bytes.count < n {
      guard let part = try output.fileHandleForReading.read(upToCount: n - bytes.count),
        !part.isEmpty
      else { throw CocoaError(.fileReadUnknown) }
      bytes.append(part)
    }
    return bytes
  }
  func exchange(_ data: Data) throws -> Data {
    var len = UInt32(data.count).littleEndian
    try input.fileHandleForWriting.write(contentsOf: withUnsafeBytes(of: &len) { Data($0) } + data)
    let size = try read(4).word(0)
    guard size <= 16 << 20 else { throw CocoaError(.fileReadTooLarge) }
    return try read(size)
  }
  func close() {
    try? input.fileHandleForWriting.close()
    if child.isRunning { child.terminate() }
  }
}

extension Data {
  fileprivate func word(_ at: Int) -> Int {
    withUnsafeBytes {
      Int(UInt32(littleEndian: $0.loadUnaligned(fromByteOffset: at, as: UInt32.self)))
    }
  }
}

struct FieldEdit {
  let index: Int
  let old, new: UInt8
  static func changes(_ before: Data, _ after: Data) -> [FieldEdit] {
    precondition(before.count == after.count)
    var edits = [FieldEdit]()
    before.withUnsafeBytes { (a: UnsafeRawBufferPointer) in
      after.withUnsafeBytes { (b: UnsafeRawBufferPointer) in
        for i in a.indices where a[i] != b[i] {
          edits.append(FieldEdit(index: i, old: a[i], new: b[i]))
        }
      }
    }
    return edits
  }
}

final class Workshop {
  private let peer: Participant
  private var accepted = Data()
  private var queued = false, busy = false
  private weak var file: ScoreFile?
  private let proof: String?
  private var verified = false
  private var received = 0

  init(invite: URL, proof: String?) throws {
    self.proof = proof
    peer = try Participant(invite)
  }
  func start(_ file: ScoreFile) {
    self.file = file
    file.room = self
    NSDocumentController.shared.addDocument(file)
    poll()
  }
  deinit { peer.close() }
  func submit() {
    queued = true
    poll()
  }

  private func poll() {
    guard !busy, let file else { return }
    busy = true
    let sent = queued ? file.project.bytes : accepted
    queued = false
    DispatchQueue.global(qos: .userInitiated).async { [weak self, peer, accepted] in
      let response = Result { () -> Data in
        var data = Data()
        if sent != accepted {
          for field in FieldEdit.changes(accepted, sent) {
            let row = [UInt32(field.index), UInt32(field.old), UInt32(field.new)]
            row.withUnsafeBytes { data.append(contentsOf: $0) }
          }
        }
        return try peer.exchange(data)
      }
      DispatchQueue.main.async { [weak self] in self?.receive(response, sent) }
    }
  }
  private func receive(_ response: Result<Data, Error>, _ sent: Data) {
    guard let file, file.room === self else { return }
    do {
      let data = try response.get()
      if !data.isEmpty {
        if accepted.isEmpty {
          let type = data.starts(with: "Extended Module: ".utf8) ? "FastTracker XM" : "Pattern"
          try file.read(from: data, ofType: type)
          file.fileType = type
          accepted = data
          file.makeWindowControllers()
          let editor = file.windowControllers[0].window!.contentView as! Editor
          if proof == nil { file.showWindows() }
          editor.layoutSubtreeIfNeeded()
          editor.title.stringValue = "Workshop"
          editor.modes.setLabel("Local graph", forSegment: 2)
          editor.modes.toolTip =
            "This monitor uses the local patch. Rewire the room on the Workshop wall."
          editor.play.toolTip =
            "Play or pause this Mac’s preview. The room shares score edits and keeps playing independently."
          editor.stop.toolTip = "Stop this Mac’s preview."
          if proof != nil {
            editor.grid.edit(-1, move: false)
            if file.project.sampled
              && ProcessInfo.processInfo.environment["PATTERN_TEST_AUDIO"] == "1"
            {
              try file.project.play(muted: true)
            }
          }
        } else {
          guard data.count % 12 == 0 else { throw CocoaError(.fileReadCorruptFile) }
          var latest = accepted
          for at in stride(from: 0, to: data.count, by: 12) {
            let i = data.word(at)
            guard i < latest.count, latest[i] == data.word(at + 4), data.word(at + 8) < 256 else {
              throw CocoaError(.fileReadCorruptFile)
            }
            latest[i] = UInt8(data.word(at + 8))
          }
          let local = file.project.bytes
          var merged = latest
          if local != sent {
            for f in FieldEdit.changes(sent, local) { merged[f.index] = f.new }
          }
          verified = verified || accepted != sent
          accepted = latest
          if local != merged {
            file.project.replace(merged)
            guard file.project.bytes == merged else { throw CocoaError(.fileReadCorruptFile) }
            if let proof, verified,
              let editor = file.windowControllers.first?.window?.contentView as? Editor
            {
              received += FieldEdit.changes(local, merged).count
              if received
                >= (Int(ProcessInfo.processInfo.environment["PATTERN_TEST_CHANGES"] ?? "1") ?? 1)
              {
                if file.project.sampled {
                  let shared = file.project.bytes
                  file.undoManager?.undo()
                  precondition(FieldEdit.changes(shared, file.project.bytes).count == 1)
                  file.undoManager?.redo()
                  precondition(file.project.bytes == shared)
                }
                if file.project.playing {
                  file.project.refresh()
                  precondition(file.project.view.playing >= 0)
                  editor.sync()
                }
                snapshot(editor, proof + ".mac.png")
                try latest.write(to: URL(fileURLWithPath: proof + ".received"), options: .atomic)
                print("Workshop confirmed Swift edit and received browser edit")
                peer.close()
                exit(0)
              }
            }
          }
        }
      }
      busy = false
      DispatchQueue.main.asyncAfter(deadline: .now() + (queued ? 0 : 0.033)) { [weak self] in
        self?.poll()
      }
    } catch {
      file.room = nil
      if proof != nil {
        print(error)
        exit(1)
      }
      if file.windowControllers.isEmpty {
        file.close()
        NSApp.presentError(error)
      } else {
        file.windowControllers.first?.window?.title = "Detached — Save a local copy"
      }
    }
  }
}
