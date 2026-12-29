import AppKit
import ClassGuardCore

/// Counts how long each app is in front while someone is using this Mac, when
/// the server asks for it. Only the app's name and ID are kept, never what is
/// in its windows.
@MainActor
final class AppUseRecorder {
    private var log: AppUseLog
    private var lastLook: Date?
    private var timer: Timer?
    private var changed = false

    private static let file = FileManager.default
        .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("ClassGuard/app-use.json")

    /// Whether the menu should say that the school can see app use.
    var isOn: Bool { log.rule.record }

    init() {
        log = (try? Data(contentsOf: Self.file)).flatMap { try? JSONDecoder().decode(AppUseLog.self, from: $0) } ?? AppUseLog()
    }

    func start() {
        let timer = Timer(timeInterval: AppUse.interval, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.look() }
        }
        timer.tolerance = 1
        // Also while a menu is open.
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }

    private func look() {
        let now = Date()
        let seconds = AppUse.countable(since: lastLook, now: now)
        lastLook = now
        guard seconds > 0, log.rule.allows(now), Self.someoneIsUsingThisMac,
              let app = NSWorkspace.shared.frontmostApplication,
              app.processIdentifier != ProcessInfo.processInfo.processIdentifier,
              let id = app.bundleIdentifier ?? app.localizedName, id != "com.apple.loginwindow" else { return }
        log.add(day: AppUse.day(now), id: id, name: app.localizedName ?? id, seconds: seconds)
        changed = true
    }

    private static var someoneIsUsingThisMac: Bool {
        // Not locked, and not switched to another user.
        guard let session = CGSessionCopyCurrentDictionary() as? [String: Any],
              session[kCGSessionOnConsoleKey as String] as? Bool == true,
              session["CGSSessionScreenIsLocked"] as? Bool != true,
              // kCGAnyInputEventType, which Swift has no name for.
              let anyInput = CGEventType(rawValue: ~0) else { return false }
        return CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: anyInput) < AppUse.idleLimit
    }

    /// What to send with this check-in. Saved first, so that it has the same
    /// number if this Mac restarts before the server answers.
    func nextBatch() -> AppUseBatch? {
        let before = log
        let oldest = Date().addingTimeInterval(-Double(AppUseLog.keepDays) * 86_400)
        log.dropBefore(AppUse.day(oldest))
        let batch = log.next()
        if log != before { changed = true }
        save()
        return batch
    }

    func apply(_ settings: ServerSettings) {
        let before = log
        log.apply(rule: AppUseRule(record: settings.recordAppUse ?? false, hours: settings.appUseHours),
                  received: settings.appUseReceived, today: AppUse.day(Date()))
        if log != before { changed = true }
        save()
    }

    private func save() {
        guard changed else { return }
        do {
            try FileManager.default.createDirectory(at: Self.file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONEncoder().encode(log).write(to: Self.file, options: .atomic)
            changed = false
        } catch {
            // Tried again a minute later. Until then it is only in memory.
        }
    }
}
