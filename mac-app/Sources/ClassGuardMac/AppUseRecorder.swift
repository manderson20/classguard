import AppKit
import ClassGuardCore
import IOKit.pwr_mgt

/// Counts how long each app is in front while someone is using this Mac, and
/// which others are open, when the server asks for it. Only the app's name and ID
/// are kept, never what is in its windows.
@MainActor
final class AppUseRecorder {
    private var log: AppUseLog
    private var lastLook: TimeInterval?
    private var screenSaverIsOn = false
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
        for (name, isOn) in [("com.apple.screensaver.didstart", true), ("com.apple.screensaver.didstop", false)] {
            DistributedNotificationCenter.default().addObserver(forName: .init(name), object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.screenSaverIsOn = isOn }
            }
        }
    }

    /// The time, also when this Mac's own clock is wrong.
    private var time: Date { Date().addingTimeInterval(log.clockOffset) }

    private func look() {
        let uptime = ProcessInfo.processInfo.systemUptime
        let seconds = AppUse.countable(since: lastLook, now: uptime)
        lastLook = uptime
        let now = time
        guard seconds > 0, log.rule.allows(now), !screenSaverIsOn, Self.someoneIsUsingThisMac,
              let front = NSWorkspace.shared.frontmostApplication,
              // ClassGuard is in front while it covers the screen.
              front.processIdentifier != ProcessInfo.processInfo.processIdentifier,
              let id = Self.id(of: front), id != "com.apple.loginwindow" else { return }
        log.add(at: now, id: id, name: front.localizedName ?? id, seconds: seconds)

        // Apps with an icon in the Dock. Finder is always open, so that says nothing.
        var counted: Set<String> = [id, "com.apple.finder", Bundle.main.bundleIdentifier ?? ""]
        for app in NSWorkspace.shared.runningApplications where app.activationPolicy == .regular {
            guard let id = Self.id(of: app), counted.insert(id).inserted else { continue }
            log.addBackground(at: now, id: id, name: app.localizedName ?? id, seconds: seconds)
        }
        changed = true
    }

    private static func id(of app: NSRunningApplication) -> String? { app.bundleIdentifier ?? app.localizedName }

    private static var someoneIsUsingThisMac: Bool {
        // Not locked, and not switched to another user.
        guard let session = CGSessionCopyCurrentDictionary() as? [String: Any],
              session[kCGSessionOnConsoleKey as String] as? Bool == true,
              session["CGSSessionScreenIsLocked"] as? Bool != true,
              aDisplayIsOn,
              // kCGAnyInputEventType, which Swift has no name for.
              let anyInput = CGEventType(rawValue: ~0) else { return false }
        return AppUse.isInUse(idle: CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: anyInput),
                              displayKeptOn: displayIsKeptOn)
    }

    private static var aDisplayIsOn: Bool {
        var displays = [CGDirectDisplayID](repeating: 0, count: 16)
        var count: UInt32 = 0
        // Without an answer, the other checks decide.
        guard CGGetActiveDisplayList(16, &displays, &count) == .success else { return true }
        return displays.prefix(Int(count)).contains { CGDisplayIsAsleep($0) == 0 }
    }

    /// Whether any app asks macOS to keep the display on, as `pmset -g assertions` shows.
    private static var displayIsKeptOn: Bool {
        var status: Unmanaged<CFDictionary>?
        guard IOPMCopyAssertionsStatus(&status) == kIOReturnSuccess,
              let levels = status?.takeRetainedValue() as? [String: Int] else { return false }
        return ["PreventUserIdleDisplaySleep", "NoDisplaySleepAssertion"].contains { (levels[$0] ?? 0) > 0 }
    }

    /// What to send with this check-in. Saved first, so that it has the same
    /// number if this Mac restarts before the server answers.
    func nextBatch() -> AppUseBatch? {
        let before = log
        let oldest = time.addingTimeInterval(-Double(AppUseLog.keepDays) * 86_400)
        log.dropBefore(AppUse.day(oldest))
        let batch = log.next(now: time)
        if log != before { changed = true }
        save()
        return batch
    }

    func apply(_ settings: ServerSettings) {
        let before = log
        log.clockOffset = AppUse.clockOffset(server: settings.serverTime, now: Date())
        log.apply(rule: AppUseRule(record: settings.recordAppUse ?? false, hours: settings.appUseHours),
                  received: settings.appUseReceived, today: AppUse.day(time))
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
