import AppKit
import ClassGuardCore

private final class GateWindow: NSWindow {
    // Borderless windows refuse the keyboard by default, which would stop the
    // unlock code and VoiceOver from working.
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }
}

/// Shows, lowers and removes the pop-up to match GatePolicy.
@MainActor
final class GateController {
    private(set) var state: GateState = .hidden
    private(set) var permissionGranted: Bool?
    private var windows: [GateWindow] = []
    private var settingsOpened = false
    private var pausedUntil: Date?
    private var timer: Timer?
    private var checking = false
    private let server: ServerClient

    var onChange: (() -> Void)?

    init(server: ServerClient) { self.server = server }

    func start() {
        let center = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.didActivateApplicationNotification,
                     NSWorkspace.didLaunchApplicationNotification,
                     NSWorkspace.didTerminateApplicationNotification,
                     NSWorkspace.activeSpaceDidChangeNotification] {
            center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.apply() }
            }
        }
        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification,
                                               object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.rebuildWindows() }
        }
        timer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.refresh() }
        }
        refresh()
    }

    private func refresh() {
        guard !checking else { return }
        checking = true
        Task { @MainActor in
            let answer = await Permission.check()
            checking = false
            let previous = permissionGranted
            if let answer { permissionGranted = answer }
            if permissionGranted == true { settingsOpened = false }
            apply()
            if previous != permissionGranted { onChange?() }
        }
    }

    private func currentState() -> GateState {
        let running = NSWorkspace.shared.runningApplications.compactMap(\.bundleIdentifier)
        return GatePolicy.state(for: GateInputs(
            enabled: server.effectiveSettings.gateEnabled,
            // Unknown counts as granted: never lock a Mac on a failed check.
            permissionGranted: permissionGranted ?? true,
            pausedUntil: pausedUntil,
            examRunning: running.contains(where: GatePolicy.examBundleIDs.contains),
            settingsOpened: settingsOpened,
            frontmostBundleID: NSWorkspace.shared.frontmostApplication?.bundleIdentifier))
    }

    func apply() {
        let next = currentState()
        let changed = next != state
        state = next

        switch next {
        case .hidden:
            if !windows.isEmpty { closeWindows() }
            settingsOpened = false
        case .covering:
            // Leaving Settings for another app ends setup, so the student
            // starts again from the button.
            settingsOpened = false
            if windows.isEmpty { openWindows() }
            setLevel(.screenSaver)
            if !NSApp.isActive { NSApp.activate(ignoringOtherApps: true) }
            if NSApp.keyWindow == nil { windows.first?.makeKeyAndOrderFront(nil) }
            // Command-Tab and the Dock are off. Force Quit, Log Out, Restart
            // and Shut Down stay available on purpose.
            NSApp.presentationOptions = [.hideDock, .hideMenuBar, .disableProcessSwitching, .disableHideApplication]
        case .behindSettings:
            if windows.isEmpty { openWindows() }
            NSApp.presentationOptions = []
            setLevel(NSWindow.Level(rawValue: NSWindow.Level.normal.rawValue - 1))
        }
        if changed { onChange?() }
    }

    private func setLevel(_ level: NSWindow.Level) {
        for window in windows where window.level != level {
            window.level = level
            window.orderFrontRegardless()
        }
    }

    private func openWindows() {
        for screen in NSScreen.screens {
            let window = GateWindow(contentRect: screen.frame, styleMask: .borderless, backing: .buffered, defer: false)
            window.isReleasedWhenClosed = false
            window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
            window.title = "ClassGuard setup"
            let view = GateView(frame: NSRect(origin: .zero, size: screen.frame.size), organization: server.effectiveSettings.organizationName,
                                needsAdministrator: !Config.hasProfile)
            view.onOpenSettings = { [weak self] in self?.openSettings() }
            view.onUnlock = { [weak self] in self?.unlock($0) ?? false }
            window.contentView = view
            window.setFrame(screen.frame, display: true)
            window.orderFrontRegardless()
            windows.append(window)
        }
    }

    private func closeWindows() {
        NSApp.presentationOptions = []
        windows.forEach { $0.close() }
        windows.removeAll()
    }

    private func rebuildWindows() {
        guard !windows.isEmpty else { return }
        closeWindows()
        apply()
    }

    private func openSettings() {
        settingsOpened = true
        // Get other apps out of the way, so only Settings is above the pop-up.
        NSWorkspace.shared.hideOtherApplications()
        NSApp.presentationOptions = []
        setLevel(NSWindow.Level(rawValue: NSWindow.Level.normal.rawValue - 1))
        // Adds ClassGuard to the Screen Recording list the first time.
        _ = CGRequestScreenCaptureAccess()
        if let url = URL(string: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_ScreenCapture") {
            NSWorkspace.shared.open(url)
        }
    }

    private func unlock(_ code: String) -> Bool {
        guard UnlockCode.matches(code, storedHash: server.effectiveSettings.unlockCodeHash) else { return false }
        pausedUntil = Date().addingTimeInterval(3600)
        apply()
        return true
    }
}
