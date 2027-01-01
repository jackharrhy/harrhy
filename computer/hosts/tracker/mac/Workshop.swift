import AppKit

// An explicitly attached document has a single optimistic edit in flight.
// Preserve later gestures locally until the previous one is confirmed.
final class Workshop {
  private let directory: URL
  private let identity: Data
  private var accepted: Data
  private var sent: Data?
  private var deadline = Date()
  private var timer: Timer?
  private weak var file: ScoreFile?
  private let proof: String?
  private var verified = false

  init(directory: URL, proof: String?) throws {
    let current = try Data(contentsOf: directory.appendingPathComponent("current"))
    guard current.count > 12 else { throw CocoaError(.fileReadCorruptFile) }
    self.directory = directory
    self.proof = proof
    identity = Data(current.prefix(12))
    accepted = Data(current.dropFirst(12))
  }
  func start(_ file: ScoreFile) throws {
    try file.read(from: accepted, ofType: "Pattern")
    self.file = file
    file.room = self
    NSDocumentController.shared.addDocument(file)
    file.makeWindowControllers()
    let editor = file.windowControllers[0].window!.contentView as! Editor
    if proof == nil { file.showWindows() }
    editor.layoutSubtreeIfNeeded()
    editor.title.stringValue = "Workshop"
    timer = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in
      self?.poll()
    }
    if proof != nil { editor.grid.edit(-1, move: false) }
  }
  deinit { timer?.invalidate() }
  func submit() {
    guard let file, sent == nil else { return }
    let next = file.project.bytes
    if next == accepted { return }
    let edit = directory.appendingPathComponent("edit")
    guard !FileManager.default.fileExists(atPath: edit.path) else { return }
    do {
      try (identity + accepted + next).write(to: edit, options: .atomic)
      sent = next
      deadline = Date().addingTimeInterval(2)
    } catch { detach() }
  }
  private func detach() {
    timer?.invalidate()
    file?.room = nil
    file?.windowControllers.first?.window?.title = "Detached — Save a local copy"
  }
  private func poll() {
    guard let file, let editor = file.windowControllers.first?.window?.contentView as? Editor,
      let current = try? Data(contentsOf: directory.appendingPathComponent("current")),
      current.count == 12 + accepted.count, current.starts(with: identity)
    else {
      detach()
      return
    }
    if editor.env.before != nil { return }
    let latest = Data(current.dropFirst(12))
    var updated = latest
    let local = file.project.bytes
    if let sent {
      let done = sent.indices.allSatisfy { sent[$0] == accepted[$0] || latest[$0] == sent[$0] }
      if !done && Date() < deadline { return }
      if !done {
        // Keep unsent changes recoverable. Never silently switch projects.
        detach()
        return
      }
      for i in local.indices where local[i] != sent[i] { updated[i] = local[i] }
      self.sent = nil
      verified = true
    } else if latest == accepted {
      return
    }
    accepted = latest
    if local != updated {
      // Old whole-document undo snapshots must not undo a collaborator.
      file.undoManager?.removeAllActions()
      file.project.replace(updated)
      if let proof, verified {
        snapshot(editor, proof)
        try! latest.write(to: directory.appendingPathComponent("received"))
        print("Workshop confirmed Swift edit and received browser edit")
      }
    }
    submit()
  }
}
