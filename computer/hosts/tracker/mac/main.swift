import AppKit

func menu(_ title: String, _ entries: [(String, String, String)]) {
  let m = NSMenu(title: title)
  let item = NSMenuItem()
  item.submenu = m
  NSApp.mainMenu!.addItem(item)
  for (s, a, k) in entries {
    let i = m.addItem(withTitle: s, action: NSSelectorFromString(a), keyEquivalent: k.lowercased())
    if !k.isEmpty && k.uppercased() == k { i.keyEquivalentModifierMask = [.command, .shift] }
  }
}
func snapshot(_ v: NSView, _ path: String) {
  v.layoutSubtreeIfNeeded()
  v.displayIfNeeded()
  let rep = v.bitmapImageRepForCachingDisplay(in: v.bounds)!
  v.cacheDisplay(in: v.bounds, to: rep)
  try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
}
final class App: NSObject, NSApplicationDelegate {
  let docs = NSDocumentController.shared
  func application(_ application: NSApplication, willPresentError error: Error) -> Error {
    if CommandLine.arguments.contains("--proof") {
      print(error as NSError)
      exit(1)
    }
    return error
  }
  func applicationShouldOpenUntitledFile(_ sender: NSApplication) -> Bool {
    !CommandLine.arguments.contains("--proof") && !CommandLine.arguments.contains("--attach")
  }
  @objc func joinRoom(_ sender: Any?) {
    let panel = NSOpenPanel()
    panel.title = "Join Workshop with invitation"
    guard panel.runModal() == .OK, let url = panel.url else { return }
    do { try Workshop(invite: url, proof: nil).start() } catch {
      NSApp.presentError(error)
    }
  }
  func applicationDidFinishLaunching(_ n: Notification) {
    let args = CommandLine.arguments
    let capture = ProcessInfo.processInfo.environment["PATTERN_TEST_CAPTURE"]
    if let i = args.firstIndex(of: "--attach"), args.count > i + 1 {
      do {
        var selector: String?
        if let j = args.firstIndex(of: "--instance") {
          guard args.count > j + 1 else { throw CocoaError(.fileReadCorruptFile) }
          selector = args[j + 1]
        }
        let session = try Workshop(
          invite: URL(fileURLWithPath: args[i + 1]),
          proof: capture, selector: selector)
        session.start()
      } catch {
        print(error)
        exit(1)
      }
    } else if let i = args.firstIndex(of: "--proof"), args.count > i + 1, let capture {
      do {
        let input = URL(fileURLWithPath: args[i + 1])
        let type = try docs.typeForContents(of: input)
        guard let blank = try docs.makeUntitledDocument(ofType: type) as? ScoreFile,
          let file = try docs.makeDocument(withContentsOf: input, ofType: type) as? ScoreFile
        else { throw CocoaError(.fileReadCorruptFile) }
        if file.project.sampled {
          file.makeWindowControllers()
          let editor = file.windowControllers[0].window!.contentView as! Editor
          editor.layoutSubtreeIfNeeded()
          let initial = try Data(contentsOf: input)
          precondition(file.project.bytes == initial)
          file.project.view.field = 4
          editor.grid.edit(-1, move: false)
          let edited = file.project.bytes
          precondition(edited != initial)
          let copyURL = URL(fileURLWithPath: capture + ".xm")
          try file.write(to: copyURL, ofType: type)
          let copy = try docs.makeDocument(withContentsOf: copyURL, ofType: type) as! ScoreFile
          precondition(copy.project.bytes == edited)
          copy.close()
          file.undoManager!.undo()
          precondition(file.project.bytes == initial)
          file.undoManager!.redo()
          precondition(file.project.bytes == edited)
          file.undoManager!.undo()
          precondition(file.project.bytes == initial)
          file.project.view.field = 0
          if let s = ProcessInfo.processInfo.environment["PATTERN_TEST_ORDER"], let order = Int32(s)
          {
            precondition(st_cue(file.project.raw, order) == 1)
            file.project.view.order = order
            file.project.view.instrument = min(2, file.project.view.instruments - 1)
          }
          try file.project.play(muted: true)
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            editor.grid.edit(-1, move: false)
            file.undoManager!.undo()
            precondition(file.project.bytes == initial)
          }
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) {
            editor.sync()
            precondition(file.project.view.playing > 0)
            snapshot(editor, capture)
            editor.modes.selectedSegment = 1
            editor.output.needsDisplay = true
            snapshot(editor, capture + ".sample.png")
            editor.modes.selectedSegment = 2
            editor.output.needsDisplay = true
            snapshot(editor, capture + ".graph.png")
            file.project.stop()
            print("XM document and muted playback passed")
            exit(0)
          }
          return
        }
        let initial = blank.project.bytes
        precondition(st_tempo(blank.project.raw, 135) == 1)
        precondition(st_macro(blank.project.raw, 0, 0, 8) == 8)
        precondition(st_edit(blank.project.raw, &blank.project.view, 108) == 1)
        let clone = try Project(data: blank.project.bytes)
        precondition(clone.bytes != initial && clone.bytes == blank.project.bytes)
        blank.close()
        file.makeWindowControllers()
        let root = file.windowControllers[0].window!.contentView as! Editor
        root.layoutSubtreeIfNeeded()
        let data = file.project.bytes
        root.grid.edit(110)
        precondition(file.project.bytes != data)
        let saved = URL(fileURLWithPath: capture + ".pat1")
        try file.write(to: saved, ofType: "Pattern")
        let reopened = try docs.makeDocument(withContentsOf: saved, ofType: type) as! ScoreFile
        precondition(reopened.project.bytes == file.project.bytes)
        reopened.close()
        file.undoManager!.undo()
        precondition(file.project.bytes == data)
        try file.project.play(muted: true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
          root.grid.edit(-1, move: false)
          file.undoManager?.undo()
          precondition(file.project.bytes == data)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
          file.project.refresh()
          precondition(file.project.view.playing > 0)
          print(
            "New, Open, Save, reopen, muted playback, live edit and Undo passed at row",
            file.project.view.playing)
          root.sync()
          snapshot(root, capture)
          file.project.stop()
          exit(0)
        }
      } catch {
        print(error)
        exit(1)
      }
    }
  }
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool
  {
    if !flag && docs.documents.isEmpty { docs.newDocument(nil) }
    return true
  }
}
if CommandLine.arguments.contains("--proof") || CommandLine.arguments.contains("--attach") {
  UserDefaults.standard.register(defaults: ["ApplePersistenceIgnoreState": true])
}
let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.appearance = NSAppearance(named: .darkAqua)
app.mainMenu = NSMenu()
menu(
  "Pattern",
  [("About Pattern", "orderFrontStandardAboutPanel:", ""), ("Quit Pattern", "terminate:", "q")])
menu(
  "File",
  [
    ("New", "newDocument:", "n"), ("Open…", "openDocument:", "o"),
    ("Join Workshop…", "joinRoom:", "j"), ("Save", "saveDocument:", "s"),
    ("Save As…", "saveDocumentAs:", "S"), ("Close", "performClose:", "w"),
  ])
menu("Edit", [("Undo", "undo:", "z"), ("Redo", "redo:", "Z")])
app.run()
