import AppKit
import ClassGuardCore
import Security

/// Quits the apps a teacher has blocked, and browsers other than Chrome when the
/// school wants that, now and whenever they are opened. During a lockdown test,
/// every app except Chrome.
@MainActor
final class AppBlocker {
    private static let chrome = LockdownTest.chrome

    private var list = BlockList()
    private var chromeOnly = false
    private var otherBrowsers: Set<String> = []
    private var closing: Set<pid_t> = []
    private var timer: Timer?
    private let notice = Notice()

    private var test: LockdownTest?
    private var testTimer: Timer?
    /// What ran when the test started. These apps can have unsaved work in them, so
    /// they are never ended, only asked to quit or hidden.
    private var openBefore: Set<pid_t> = []
    private var askedToQuit: [pid_t: Date] = [:]
    private var hidden: Set<pid_t> = []
    private var signedAs: [pid_t: String?] = [:]

    /// Whether blocks don't count for whoever is using this Mac.
    var isExempt: () -> Bool = { false }

    var hasActiveBlocks: Bool { !list.isEmpty() }

    func start() {
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didLaunchApplicationNotification, object: nil, queue: .main) { [weak self] note in
            guard let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
            MainActor.assumeIsolated {
                guard let self else { return }
                // It may be a browser that was only just installed.
                self.findBrowsers()
                self.keepToTest(app)
                guard !app.isTerminated, self.isBlocked(app) else { return }
                app.forceTerminate()
                self.explain(app)
            }
        }
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] note in
            guard let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
            MainActor.assumeIsolated { self?.keepToTest(app) }
        }
        // For apps that refuse to quit or were missed when they opened.
        timer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.quitBlockedApps() }
        }
    }

    func apply(_ apps: [LiveAnswer.BlockedApp], chromeOnly: Bool, test: LiveAnswer.Test?) {
        list.replace(with: apps)
        // A test closes other browsers too.
        self.chromeOnly = chromeOnly && test == nil
        apply(test)
        findBrowsers()
        quitBlockedApps()
    }

    // MARK: - A lockdown test

    private func apply(_ new: LiveAnswer.Test?) {
        guard let new else { return endTest() }
        if test?.id == new.id {
            test?.update(new)
            return
        }
        endTest()
        // Without Chrome there is no test on this Mac.
        guard !isExempt(), NSWorkspace.shared.urlForApplication(withBundleIdentifier: Self.chrome) != nil else { return }
        test = LockdownTest(new)
        let running = NSWorkspace.shared.runningApplications
        openBefore = Set(running.map(\.processIdentifier))
        if running.contains(where: { closesInTest($0) }) {
            notice.show("Your test is starting. Your other apps close in \(Int(LockdownTest.warning)) seconds, so save your work now.")
        }
        testTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.keepToTest() }
        }
    }

    private func endTest() {
        testTimer?.invalidate()
        testTimer = nil
        test = nil
        for app in NSWorkspace.shared.runningApplications where hidden.contains(app.processIdentifier) { app.unhide() }
        openBefore = []
        askedToQuit = [:]
        hidden = []
        signedAs = [:]
    }

    private func keepToTest() {
        guard let test else { return }
        guard test.isOn() else { return endTest() }
        let running = NSWorkspace.shared.runningApplications
        running.forEach { keepToTest($0) }
        guard test.hasWarned(), !isExempt() else { return }
        let withWindows = Self.appsWithWindows()
        for app in running where app.activationPolicy == .accessory && withWindows.contains(app.processIdentifier)
            && test.hides(toolNamed: app.bundleIdentifier, path: app.bundleURL?.path) { hide(app) }
    }

    private func keepToTest(_ app: NSRunningApplication) {
        guard let test, test.isOn(), test.hasWarned(), !isExempt() else { return }
        if app.bundleIdentifier?.lowercased() == LockdownTest.finder { return hide(app) }
        guard closesInTest(app) else { return }
        let pid = app.processIdentifier
        if !openBefore.contains(pid) {
            app.forceTerminate()
            notice.show("\(app.localizedName ?? "This app") can't be open during your test.")
        } else if let asked = askedToQuit[pid] {
            // It may be asking what to do with unsaved work. That can wait.
            if Date().timeIntervalSince(asked) > LockdownTest.grace { hide(app) }
        } else {
            askedToQuit[pid] = Date()
            app.terminate()
        }
    }

    private func hide(_ app: NSRunningApplication) {
        guard !app.isHidden else { return }
        hidden.insert(app.processIdentifier)
        app.hide()
    }

    private func closesInTest(_ app: NSRunningApplication) -> Bool {
        guard let test, app.activationPolicy == .regular else { return false }
        let pid = app.processIdentifier
        var signature: String?
        if app.bundleIdentifier?.lowercased() == Self.chrome {
            signature = signedAs[pid] ?? Self.signingID(of: app)
            signedAs[pid] = .some(signature)
        }
        return test.closes(app.bundleIdentifier, signedAs: signature, path: app.bundleURL?.path)
    }

    /// Apps with a window on the screen that is more than an icon in the menu bar.
    private static func appsWithWindows() -> Set<pid_t> {
        let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        return Set(windows.compactMap { window in
            guard let pid = window[kCGWindowOwnerPID as String] as? pid_t,
                  window[kCGWindowLayer as String] as? Int != Int(CGWindowLevelForKey(.statusWindow)),
                  window[kCGWindowAlpha as String] as? Double ?? 1 > 0,
                  let bounds = window[kCGWindowBounds as String] as? [String: Double],
                  bounds["Height"] ?? 0 > 60 else { return nil }
            return pid
        })
    }

    // MARK: - Blocked apps

    /// Every app that says it opens web pages, so there is no list to keep up to
    /// date. Without Chrome, a student would have no browser left.
    private func findBrowsers() {
        otherBrowsers = []
        guard chromeOnly, NSWorkspace.shared.urlForApplication(withBundleIdentifier: Self.chrome) != nil else { return }
        let opens = { (address: String) -> Set<String> in
            guard let url = URL(string: address) else { return [] }
            return Set(NSWorkspace.shared.urlsForApplications(toOpen: url)
                .compactMap { Bundle(url: $0)?.bundleIdentifier?.lowercased() })
        }
        otherBrowsers = opens("https://example.com").intersection(opens("http://example.com"))
            .filter { $0 != Self.chrome && BlockList.canBlock($0) }
    }

    /// A short message from the server, such as why a site didn't open.
    func show(_ message: String) { notice.show(message) }

    private func quitBlockedApps() {
        guard hasActiveBlocks || !otherBrowsers.isEmpty, !isExempt() else { return }
        for app in NSWorkspace.shared.runningApplications where !closing.contains(app.processIdentifier) && isBlocked(app) {
            // Ask first so the student can save, then insist.
            closing.insert(app.processIdentifier)
            app.terminate()
            explain(app)
            DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in
                MainActor.assumeIsolated {
                    guard let self else { return }
                    self.closing.remove(app.processIdentifier)
                    if !app.isTerminated, self.isBlocked(app) { app.forceTerminate() }
                }
            }
        }
    }

    private func isBlocked(_ app: NSRunningApplication) -> Bool {
        // Reading a signature takes longer, so only when something is blocked.
        guard !isExempt() else { return false }
        if isOtherBrowser(app) { return true }
        guard hasActiveBlocks else { return false }
        return list.isBlocked([app.bundleIdentifier, Self.signingID(of: app)])
    }

    private func isOtherBrowser(_ app: NSRunningApplication) -> Bool {
        app.bundleIdentifier.map { otherBrowsers.contains($0.lowercased()) } ?? false
    }

    private func explain(_ app: NSRunningApplication) {
        // Background helpers have no name a student would know.
        guard app.activationPolicy == .regular else { return }
        let name = app.localizedName ?? "This app"
        notice.show(isOtherBrowser(app) ? "Your school allows only Google Chrome, so \(name) was closed."
                    : "\(name) is blocked by your teacher right now.")
    }

    /// From the signature of the running process, which stays the same when a
    /// student renames the app or edits its bundle ID.
    private static func signingID(of app: NSRunningApplication) -> String? {
        var code: SecCode?
        let attributes = [kSecGuestAttributePid: app.processIdentifier] as CFDictionary
        guard SecCodeCopyGuestWithAttributes(nil, attributes, [], &code) == errSecSuccess, let code else { return nil }
        var staticCode: SecStaticCode?
        guard SecCodeCopyStaticCode(code, [], &staticCode) == errSecSuccess, let staticCode else { return nil }
        var info: CFDictionary?
        guard SecCodeCopySigningInformation(staticCode, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess
        else { return nil }
        return (info as? [String: Any])?[kSecCodeInfoIdentifier as String] as? String
    }
}

/// A short message at the top of the screen that goes away by itself.
@MainActor
private final class Notice {
    private var panel: NSPanel?
    private var shown = 0

    func show(_ text: String) {
        panel?.close()
        let label = NSTextField(wrappingLabelWithString: text)
        label.font = .systemFont(ofSize: 15, weight: .medium)
        label.isSelectable = false
        // A long site name goes on a second line instead of past the screen.
        label.frame.size = label.cell?.cellSize(forBounds: NSRect(x: 0, y: 0, width: 600, height: 300)) ?? .zero
        let size = NSSize(width: label.frame.width + 40, height: label.frame.height + 28)
        label.setFrameOrigin(NSPoint(x: 20, y: 14))
        guard let screen = NSScreen.main?.visibleFrame else { return }
        let frame = NSRect(x: screen.midX - size.width / 2, y: screen.maxY - size.height - 16, width: size.width, height: size.height)

        let panel = NSPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.isReleasedWhenClosed = false
        panel.level = .statusBar
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        let background = NSVisualEffectView(frame: NSRect(origin: .zero, size: size))
        background.material = .hudWindow
        background.state = .active
        background.wantsLayer = true
        background.layer?.cornerRadius = 12
        background.layer?.masksToBounds = true
        background.addSubview(label)
        panel.contentView = background
        panel.orderFrontRegardless()
        NSAccessibility.post(element: NSApp as Any, notification: .announcementRequested,
                             userInfo: [.announcement: text, .priority: NSAccessibilityPriorityLevel.high.rawValue])
        self.panel = panel
        shown += 1
        let mine = shown
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { [weak self] in
            MainActor.assumeIsolated {
                guard let self, self.shown == mine else { return }
                self.panel?.close()
                self.panel = nil
            }
        }
    }
}
