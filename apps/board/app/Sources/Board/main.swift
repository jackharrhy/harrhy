// Board: one small always-on-top window showing what each agent is doing.
// It only reads and writes the state file that the `board` CLI maintains.

import AppKit
import SwiftUI

let paper = Color(red: 0.992, green: 0.988, blue: 0.972)
let ink = Color(red: 0.13, green: 0.13, blue: 0.14)

struct Status {
    let kind: String, at: Double, text: String
    var word: String { kind == "ask" ? "needs you" : kind == "done" ? "done" : "working" }
    var rank: Int { kind == "ask" ? 0 : kind == "done" ? 2 : 1 }
    var tint: Color {
        kind == "ask" ? Color(red: 0.90, green: 0.42, blue: 0.10)
            : kind == "done" ? Color(red: 0.25, green: 0.60, blue: 0.36)
            : Color(red: 0.22, green: 0.45, blue: 0.85)
    }
}

struct Agent: Identifiable {
    let name: String
    var status: Status?
    var todos: [String] = []
    var id: String { name }
}

func age(_ at: Double, now: Date) -> String {
    let s = max(0, Int(now.timeIntervalSince1970 - at))
    if s < 60 { return "\(s)s" }
    if s < 3600 { return "\(s / 60)m" }
    if s < 86400 { return "\(s / 3600)h" }
    return "\(s / 86400)d"
}

final class Store: ObservableObject {
    @Published var agents: [Agent] = []
    @Published var now = Date()
    /// Goes up by one each time the board's content changes, so the strip can react.
    @Published var pulse = 0
    private var signature = ""
    /// Requests Jack has already clicked on, as "name@time". They stop flashing.
    @Published var seen: Set<String> = []

    func unseen(_ agent: Agent) -> Bool {
        guard let status = agent.status, status.kind == "ask" else { return false }
        return !seen.contains("\(agent.name)@\(status.at)")
    }

    var anyUnseen: Bool { agents.contains(where: unseen) }

    /// A click anywhere on the board means Jack has seen what is on it.
    func acknowledge() {
        for agent in agents where unseen(agent) {
            seen.insert("\(agent.name)@\(agent.status!.at)")
        }
    }
    @Published var collapsed: Set<String> = Set(UserDefaults.standard.stringArray(forKey: "collapsed") ?? []) {
        didSet { UserDefaults.standard.set(Array(collapsed), forKey: "collapsed") }
    }
    private var stamp: Date?
    private let url: URL = {
        let dir = ProcessInfo.processInfo.environment["BOARD_DIR"] ?? NSHomeDirectory() + "/.config/board"
        return URL(fileURLWithPath: dir).appendingPathComponent("state.tsv")
    }()

    init() {
        load()
        Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            guard let self else { return }
            if self.modified != self.stamp { self.load() }
            self.now = Date()
        }
    }

    private var modified: Date? {
        (try? FileManager.default.attributesOfItem(atPath: url.path))?[.modificationDate] as? Date
    }

    private var lines: [[String]] {
        ((try? String(contentsOf: url, encoding: .utf8)) ?? "").split(separator: "\n")
            .map { $0.split(separator: "\t", omittingEmptySubsequences: false).map(String.init) }
    }

    private func load() {
        stamp = modified
        let fresh = lines.map { $0.joined(separator: "\t") }.joined(separator: "\n")
        if fresh != signature {
            if !signature.isEmpty { pulse += 1 }
            signature = fresh
        }
        var byName: [String: Agent] = [:], order: [String] = []
        func agent(_ name: String) -> Agent {
            if byName[name] == nil { order.append(name) }
            return byName[name] ?? Agent(name: name)
        }
        for f in lines {
            if f.count == 5, f[0] == "A" {
                var a = agent(f[2])
                a.status = Status(kind: f[1], at: Double(f[3]) ?? Date().timeIntervalSince1970, text: f[4])
                byName[f[2]] = a
            }
            if f.count == 3, f[0] == "T" {
                var a = agent(f[1])
                a.todos.append(f[2])
                byName[f[1]] = a
            }
        }
        // Whoever needs Jack comes first, then working, then done, then list-only.
        agents = order.compactMap { byName[$0] }.enumerated()
            .sorted { ($0.element.status?.rank ?? 3, $0.offset) < ($1.element.status?.rank ?? 3, $1.offset) }
            .map(\.element)
    }

    private func write(_ kept: [[String]]) {
        let text = kept.map { $0.joined(separator: "\t") }.joined(separator: "\n") + "\n"
        try? text.write(to: url, atomically: true, encoding: .utf8)
        load()
    }

    /// Remove item `index` from one agent's list.
    func finish(_ name: String, _ index: Int) {
        var seen = -1
        write(lines.filter { f in
            guard f.count == 3, f[0] == "T", f[1] == name else { return true }
            seen += 1
            return seen != index
        })
    }

    /// Remove an agent's status line. Its list stays.
    func clear(_ name: String) {
        write(lines.filter { f in !(f.count == 5 && f[0] == "A" && f[2] == name) })
    }

    func toggle(_ name: String) {
        if collapsed.contains(name) { collapsed.remove(name) } else { collapsed.insert(name) }
    }
}

/// A small x that only shows while the pointer is over its row.
struct RemoveButton: View {
    let visible: Bool
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Image(systemName: "xmark")
                .font(.system(size: 8, weight: .bold))
                .foregroundStyle(ink.opacity(0.5))
                .frame(width: 15, height: 15)
                .background(ink.opacity(0.08), in: Circle())
        }
        .buttonStyle(.plain)
        .opacity(visible ? 1 : 0)
        .help("Remove")
    }
}

struct TodoRow: View {
    let number: Int, text: String
    let remove: () -> Void
    @State private var hovering = false

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text("\(number)")
                .font(.system(size: 11, weight: .semibold).monospacedDigit())
                .foregroundStyle(ink.opacity(0.35))
                .frame(width: 14, alignment: .trailing)
            Text(text)
                .font(.system(size: 13))
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            RemoveButton(visible: hovering, action: remove)
        }
        .onHover { hovering = $0 }
    }
}

struct AgentCard: View {
    let agent: Agent
    @ObservedObject var store: Store
    @State private var hovering = false

    var body: some View {
        let open = !store.collapsed.contains(agent.name)
        let asking = agent.status?.kind == "ask"
        let tint = agent.status?.tint ?? ink.opacity(0.3)

        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                Button { store.toggle(agent.name) } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "chevron.right")
                            .font(.system(size: 8, weight: .bold))
                            .foregroundStyle(ink.opacity(agent.todos.isEmpty ? 0 : 0.4))
                            .rotationEffect(.degrees(open ? 90 : 0))
                            .frame(width: 8)
                        Circle().fill(tint).frame(width: 7, height: 7)
                        Text(agent.name).font(.system(size: 13, weight: .semibold))
                        if !open, !agent.todos.isEmpty {
                            Text("\(agent.todos.count)")
                                .font(.system(size: 10, weight: .semibold).monospacedDigit())
                                .foregroundStyle(ink.opacity(0.45))
                                .padding(.horizontal, 5)
                                .background(ink.opacity(0.07), in: Capsule())
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                Spacer(minLength: 4)

                if let status = agent.status {
                    Text(status.word.uppercased())
                        .font(.system(size: 9, weight: .bold))
                        .kerning(0.6)
                        .foregroundStyle(asking ? Color.white : status.tint)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 1.5)
                        .background(asking ? status.tint : status.tint.opacity(0.12), in: Capsule())
                    Text(age(status.at, now: store.now))
                        .font(.system(size: 11).monospacedDigit())
                        .foregroundStyle(ink.opacity(0.4))
                        .frame(minWidth: 22, alignment: .trailing)
                    RemoveButton(visible: hovering) { store.clear(agent.name) }
                }
            }

            if let status = agent.status {
                Text(status.text)
                    .font(.system(size: 13))
                    .foregroundStyle(ink.opacity(status.kind == "done" ? 0.5 : 0.85))
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.leading, 14)
            }

            if open, !agent.todos.isEmpty {
                VStack(alignment: .leading, spacing: 3) {
                    ForEach(Array(agent.todos.enumerated()), id: \.offset) { index, todo in
                        TodoRow(number: index + 1, text: todo) { store.finish(agent.name, index) }
                    }
                }
                .padding(.top, 3)
                .padding(.leading, 8)
            }
        }
        .padding(8)
        .background(asking ? tint.opacity(0.10) : ink.opacity(0.035), in: RoundedRectangle(cornerRadius: 8))
        .background(paper, in: RoundedRectangle(cornerRadius: 8)) // opaque, so the strip passes behind the card
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(asking ? tint.opacity(0.55) : Color.clear))
        .overlay {
            // Flash until Jack clicks the board.
            if store.unseen(agent) {
                TimelineView(.animation(minimumInterval: 1.0 / 20)) { context in
                    let wave = 0.5 + 0.5 * sin(context.date.timeIntervalSinceReferenceDate * 4.2)
                    RoundedRectangle(cornerRadius: 8)
                        .fill(tint.opacity(0.16 * wave))
                        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(tint.opacity(0.9 * wave), lineWidth: 2))
                }
                .allowsHitTesting(false)
            }
        }
        .onHover { hovering = $0 }
    }
}

/// The title strip: a soft gradient coloured by what the agents are doing.
/// It drifts while anyone is working, breathes while someone needs Jack, and a
/// band of light sweeps across whenever the board changes.
struct Strip: View {
    @ObservedObject var store: Store
    @State private var sweep: CGFloat = -0.4

    private func rgb(_ r: Double, _ g: Double, _ b: Double) -> Color { Color(red: r, green: g, blue: b) }

    private var kinds: Set<String> { Set(store.agents.compactMap { $0.status?.kind }) }

    private var colors: [Color] {
        var out: [Color] = []
        if kinds.contains("ask") { out += [rgb(1.00, 0.55, 0.20), rgb(1.00, 0.42, 0.58), rgb(1.00, 0.80, 0.30)] }
        if kinds.contains("set") { out += [rgb(0.30, 0.56, 1.00), rgb(0.62, 0.46, 0.96), rgb(0.24, 0.80, 0.82)] }
        if kinds.contains("done") { out += [rgb(0.36, 0.78, 0.52), rgb(0.62, 0.86, 0.40)] }
        if out.isEmpty { out = [rgb(0.96, 0.72, 0.80), rgb(0.98, 0.88, 0.62), rgb(0.70, 0.90, 0.80), rgb(0.72, 0.80, 0.98)] }
        return out
    }

    var body: some View {
        let flashing = store.anyUnseen
        let moving = kinds.contains("set") || flashing
        let key = kinds.sorted().joined(separator: "+")
        TimelineView(.animation(minimumInterval: 1.0 / 20, paused: !moving)) { context in
            let t = context.date.timeIntervalSinceReferenceDate
            // One slow pass every 75 seconds. Each palette is stretched over five
            // window widths, so only a soft slice of it is on screen at a time.
            let phase = CGFloat((t / 75).truncatingRemainder(dividingBy: 1)) * 5
            let breath = flashing ? 0.62 + 0.38 * (0.5 + 0.5 * sin(t * 4.2)) : 1
            ZStack {
                LinearGradient(colors: colors + colors + [colors[0]],
                               startPoint: UnitPoint(x: -phase, y: 0.5), endPoint: UnitPoint(x: 10 - phase, y: 0.5))
                    .id(key)
                    .transition(.opacity)
            }
            .opacity(0.80 * breath)
        }
        // Cross-fade between palettes when the overall state changes.
        .animation(.easeInOut(duration: 1.6), value: key)
        .overlay {
            GeometryReader { geo in
                LinearGradient(colors: [.clear, .white.opacity(0.75), .clear], startPoint: .leading, endPoint: .trailing)
                    .frame(width: geo.size.width * 0.35)
                    .offset(x: geo.size.width * sweep)
            }
        }
        // Fade into the paper so it reads as part of the window, not a bar on top of it.
        // An eased fall-off, steep at first and very gentle at the end, so there is no visible edge.
        .mask(LinearGradient(stops: [
            .init(color: .black, location: 0),
            .init(color: .black.opacity(0.72), location: 0.18),
            .init(color: .black.opacity(0.46), location: 0.36),
            .init(color: .black.opacity(0.25), location: 0.54),
            .init(color: .black.opacity(0.11), location: 0.72),
            .init(color: .black.opacity(0.03), location: 0.88),
            .init(color: .clear, location: 1),
        ], startPoint: .top, endPoint: .bottom))
        .onChange(of: store.pulse) {
            sweep = -0.4
            withAnimation(.easeOut(duration: 1.0)) { sweep = 1.1 }
        }
        .allowsHitTesting(false)
    }
}

struct BoardView: View {
    @ObservedObject var store: Store

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(store.agents) { AgentCard(agent: $0, store: store) }
            if store.agents.isEmpty {
                Text("Nothing running").font(.system(size: 13)).foregroundStyle(ink.opacity(0.4)).padding(4)
            }
        }
        .foregroundStyle(ink)
        .padding(.horizontal, 10)
        .padding(.bottom, 10)
        .padding(.top, 28) // the colour strip: drag here; the window buttons appear on hover
        .frame(width: 380, alignment: .leading)
        .background(alignment: .top) { Strip(store: store).frame(height: 96) }
        .background(paper)
        .environment(\.colorScheme, .light)
    }
}

/// Hosting view that reports when the pointer enters or leaves the window.
final class HoverHost<Content: View>: NSHostingView<Content> {
    var onHover: (Bool) -> Void = { _ in }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        trackingAreas.filter { $0.owner === self }.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }

    override func mouseEntered(with event: NSEvent) { onHover(true) }
    override func mouseExited(with event: NSEvent) { onHover(false) }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    var window: NSWindow!
    let store = Store()

    /// The close and minimise buttons only show while the pointer is over the window.
    private func showButtons(_ visible: Bool) {
        for kind in [NSWindow.ButtonType.closeButton, .miniaturizeButton] {
            window.standardWindowButton(kind)?.animator().alphaValue = visible ? 1 : 0
        }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let host = HoverHost(rootView: BoardView(store: store))
        host.onHover = { [weak self] in self?.showButtons($0) }
        // The content draws under the title bar itself, so no extra inset is wanted. Without
        // this the window is taller than its content by the height of the title bar.
        host.safeAreaRegions = []
        // A real window: drag it by the top strip or any empty area, minimise it, close it.
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 380, height: 120),
                          styleMask: [.titled, .closable, .miniaturizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.contentView = host
        window.title = "Board"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.standardWindowButton(.zoomButton)?.isHidden = true
        window.backgroundColor = NSColor(paper)
        window.appearance = NSAppearance(named: .aqua)
        window.level = .floating
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        window.isMovableByWindowBackground = true
        window.hidesOnDeactivate = false
        window.isReleasedWhenClosed = false

        // Keep the top-left corner fixed as the content grows and shrinks.
        host.postsFrameChangedNotifications = true
        NotificationCenter.default.addObserver(forName: NSView.frameDidChangeNotification, object: host, queue: .main) { [weak self] _ in
            self?.fit()
        }
        if !window.setFrameUsingName("board") {
            let screen = NSScreen.main?.visibleFrame ?? .zero
            window.setFrameTopLeftPoint(NSPoint(x: screen.maxX - 400, y: screen.maxY - 20))
        }
        window.setFrameAutosaveName("board")
        fit()
        showButtons(false)
        window.orderFrontRegardless()

        // Any click on the board counts as "seen", and stops the flashing.
        NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { [weak self] event in
            self?.store.acknowledge()
            return event
        }
    }

    private func fit() {
        let size = window.contentView?.fittingSize ?? .zero
        let top = window.frame.maxY
        window.setFrame(NSRect(x: window.frame.minX, y: top - size.height, width: size.width, height: size.height), display: true)
    }

    // `board open` while it is already running brings the window back.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.orderFrontRegardless()
        return false
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
