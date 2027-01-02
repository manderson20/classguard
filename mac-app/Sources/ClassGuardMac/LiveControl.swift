import AppKit
import ClassGuardCore

/// Keeps one request open on the server, so that a teacher's lock, app block or
/// look at the screen reaches this Mac within a second or two.
@MainActor
final class LiveControl {
    private let server: ServerClient
    private let gate: GateController
    private let blocker: AppBlocker
    private var rev: String?
    private var failures = 0
    private(set) var viewedAt: Date?

    var onViewed: (() -> Void)?

    /// Whether someone looked at this screen in the last few seconds.
    var isBeingViewed: Bool { viewedAt.map { Date().timeIntervalSince($0) < 15 } ?? false }

    init(server: ServerClient, gate: GateController, blocker: AppBlocker) {
        self.server = server
        self.gate = gate
        self.blocker = blocker
    }

    func start() {
        Task { @MainActor [weak self] in
            while let self {
                let pause = await self.ask()
                try? await Task.sleep(nanoseconds: UInt64(pause * 1_000_000_000))
            }
        }
    }

    /// Returns how many seconds to wait before asking again.
    private func ask() async -> Double {
        // Someone else is using this Mac. Their copy of the app asks instead.
        guard Self.isOnConsole else { rev = nil; return 5 }
        guard Config.deviceKey != nil, let serial = Server.serialNumber else { return 60 }
        do {
            let data = try await Server.post("live", LiveRequest(serialNumber: serial, rev: rev), timeout: 40)
            let answer = try JSONDecoder().decode(LiveAnswer.self, from: data)
            failures = 0
            apply(answer, serial: serial)
            return 0.2
        } catch {
            // What is on stays on until its own time runs out. Losing Wi-Fi must
            // not end a lock, or keep one forever.
            failures += 1
            return min(30, Double(failures) * 3) + Double.random(in: 0...2)
        }
    }

    private func apply(_ answer: LiveAnswer, serial: String) {
        if answer.rev != rev {
            rev = answer.rev
            gate.lock = answer.lock.map { ScreenLock($0) }
            blocker.apply(answer.blockedApps, chromeOnly: answer.chromeOnly, test: answer.test)
        }
        if let notice = answer.notice { blocker.show(notice) }
        if answer.sendApps {
            let apps = NSWorkspace.shared.runningApplications
                .filter { $0.activationPolicy == .regular }
                .compactMap { app in app.bundleIdentifier.map { LiveReply.App(id: $0, name: app.localizedName ?? $0) } }
            reply(LiveReply(serialNumber: serial, apps: apps))
        }
        // Without the permission, asking for a picture would make macOS ask the
        // student for it again and again.
        if let size = answer.sendScreen, gate.permissionGranted == true {
            viewedAt = Date()
            onViewed?()
            Task { @MainActor in
                guard let jpeg = try? await ScreenCapture.picture(size) else { return }
                reply(LiveReply(serialNumber: serial, screen: .init(jpeg: jpeg, size: size)))
            }
        }
    }

    private func reply(_ reply: LiveReply) {
        Task { @MainActor in _ = try? await Server.post("reply", reply, timeout: 15) }
    }

    private static var isOnConsole: Bool {
        let session = CGSessionCopyCurrentDictionary() as? [String: Any]
        return session?[kCGSessionOnConsoleKey as String] as? Bool == true
    }
}
