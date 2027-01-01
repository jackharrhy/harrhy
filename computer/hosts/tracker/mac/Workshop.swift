import AppKit

// The helper owns the authenticated transport. There is one outstanding
// transaction per tab, including the current route snapshot and room clock.
private enum AttachmentError: Error { case closed, revoked }

private final class Participant {
  let child = Process()
  let input = Pipe(), output = Pipe()
  init(_ invite: URL, selector: String?) throws {
    guard let url = Bundle.main.url(forAuxiliaryExecutable: "participant") else {
      throw CocoaError(.executableNotLoadable)
    }
    child.executableURL = url
    child.arguments = ["document", invite.path] + (selector.map { [$0] } ?? [])
    // Revocation may close the pipe between polls. Report EPIPE to the
    // document so other windows and unsaved work survive the disconnect.
    guard fcntl(input.fileHandleForWriting.fileDescriptor, F_SETNOSIGPIPE, 1) == 0 else {
      throw CocoaError(.fileWriteUnknown)
    }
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
    if size == Int(UInt32.max) { throw AttachmentError.closed }
    if size == Int(UInt32.max) - 1 { throw AttachmentError.revoked }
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
  private var instance: String?
  private var graph = ""
  private let watch: FileHandle?
  private var nextLog: TimeInterval = 0

  init(invite: URL, proof: String?, selector: String? = nil) throws {
    self.proof = proof
    if let selector {
      let parts = selector.split(separator: ":", omittingEmptySubsequences: false)
      guard parts.count == 3, parts.allSatisfy({ UInt32($0) != nil }) else {
        throw CocoaError(.fileReadCorruptFile)
      }
      instance = parts.map { String(UInt32($0)!) }.joined(separator: ":")
    }
    if let proof, ProcessInfo.processInfo.environment["PATTERN_TEST_WATCH"] == "1" {
      let url = URL(fileURLWithPath: proof + ".watch.jsonl")
      try Data().write(to: url)
      watch = try FileHandle(forWritingTo: url)
    } else {
      watch = nil
    }
    peer = try Participant(invite, selector: instance)
  }
  func start() {
    let file = ScoreFile(workshop: self)
    self.file = file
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
      let frame = try response.get()
      if !frame.isEmpty {
        guard frame.count >= 20 else { throw CocoaError(.fileReadCorruptFile) }
        let board = frame.word(0), node = frame.word(4), generation = frame.word(8)
        let tick = frame.word(12), n = frame.word(16)
        let key = "\(board):\(node):\(generation)"
        guard instance == nil || instance == key, n <= frame.count - 20 else {
          throw CocoaError(.fileReadCorruptFile)
        }
        instance = key
        if n > 0 {
          guard let text = String(data: frame[20..<(20 + n)], encoding: .utf8) else {
            throw CocoaError(.fileReadCorruptFile)
          }
          graph = text
        }
        let data = frame.subdata(in: (20 + n)..<frame.count)
        if accepted.isEmpty {
          guard !graph.isEmpty else { throw CocoaError(.fileReadCorruptFile) }
          let type = data.starts(with: "Extended Module: ".utf8) ? "FastTracker XM" : "Pattern"
          try file.read(from: data, ofType: type)
          file.fileType = type
          accepted = data
          file.makeWindowControllers()
          let editor = file.windowControllers[0].window!.contentView as! Editor
          if proof == nil { file.showWindows() }
          editor.layoutSubtreeIfNeeded()
          if proof != nil && watch == nil {
            editor.grid.edit(-1, move: false)
          }
        } else if !data.isEmpty {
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
                precondition(!file.project.playing && file.project.view.playing == -1)
                editor.workshop(key, tick: tick, graph: graph)
                snapshot(editor, proof + ".mac.png")
                try latest.write(to: URL(fileURLWithPath: proof + ".received"), options: .atomic)
                print("Workshop confirmed Swift edit and received browser edit")
                peer.close()
                exit(0)
              }
            }
          }
        }
        guard let editor = file.windowControllers.first?.window?.contentView as? Editor else {
          throw CocoaError(.fileReadCorruptFile)
        }
        editor.workshop(key, tick: tick, graph: n > 0 ? graph : nil)
        if let watch, let proof, n > 0 || ProcessInfo.processInfo.systemUptime >= nextLog {
          precondition(!file.project.playing && file.project.view.playing == -1)
          if n > 0 { snapshot(editor, proof + ".mac.png") }
          var row = try JSONSerialization.data(withJSONObject: [
            "board": board, "node": node, "generation": generation, "tick": tick, "graph": graph,
          ])
          row.append(10)
          try watch.write(contentsOf: row)
          nextLog = ProcessInfo.processInfo.systemUptime + 0.25
        }
      } else if !accepted.isEmpty {
        throw CocoaError(.fileReadUnknown)
      }
      busy = false
      DispatchQueue.main.asyncAfter(deadline: .now() + (queued ? 0 : 0.033)) { [weak self] in
        self?.poll()
      }
    } catch {
      file.room = nil
      if proof != nil {
        if case AttachmentError.closed = error {
          print("Pattern detached from closed performance")
          exit(0)
        }
        if case AttachmentError.revoked = error {
          print("Pattern detached after revocation")
          exit(0)
        }
        print(error)
        exit(1)
      }
      if file.windowControllers.isEmpty {
        file.close()
        NSApp.presentError(error)
      } else {
        (file.windowControllers.first?.window?.contentView as? Editor)?.detached()
        file.windowControllers.first?.window?.title = "Detached — Save a local copy"
      }
    }
  }
}
