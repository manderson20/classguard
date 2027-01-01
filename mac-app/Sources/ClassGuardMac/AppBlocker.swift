import AppKit
import ClassGuardCore
import Security

/// Quits the apps a teacher has blocked, and browsers other than Chrome when the
/// school wants that, now and whenever they are opened.
@MainActor
final class AppBlocker {
    private static let chrome = "com.google.chrome"

    private var list = BlockList()
    private var chromeOnly = false
    private var otherBrowsers: Set<String> = []
    private var closing: Set<pid_t> = []
    private var timer: Timer?
    private let notice = Notice()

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
                guard self.isBlocked(app) else { return }
                app.forceTerminate()
                self.explain(app)
            }
        }
        // For apps that refuse to quit or were missed when they opened.
        timer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.quitBlockedApps() }
        }
    }

    func apply(_ apps: [LiveAnswer.BlockedApp], chromeOnly: Bool) {
        list.replace(with: apps)
        self.chromeOnly = chromeOnly
        findBrowsers()
        quitBlockedApps()
    }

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
