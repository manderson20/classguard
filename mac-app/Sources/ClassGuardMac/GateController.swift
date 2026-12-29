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
    private(set) var administrator: Bool?
    /// Set while a teacher has this Mac locked.
    var lock: ScreenLock? { didSet { if lock != oldValue { apply() } } }
    private var windows: [GateWindow] = []
    private var settingsOpened = false
    private var step: SetupStep?
    /// What the windows show: a teacher's lock comes before setup.
    private var shownLock: ScreenLock?
    private var pausedUntil: Date?
    private var timer: Timer?
    private var checking = false
    private var triedToActivate = false
    private let server: ServerClient
    private let location: LocationReporter

    var onChange: (() -> Void)?

    init(server: ServerClient, location: LocationReporter) {
        self.server = server
        self.location = location
    }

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
            administrator = await Administrator.check()
            let answer = await Permission.check()
            checking = false
            let previous = permissionGranted
            if let answer { permissionGranted = answer }
            apply()
            if previous != permissionGranted { onChange?() }
        }
    }

    private func currentState() -> GateState {
        let running = NSWorkspace.shared.runningApplications.compactMap(\.bundleIdentifier)
        return GatePolicy.state(for: GateInputs(
            step: step,
            locked: shownLock != nil,
            pausedUntil: pausedUntil,
            examRunning: running.contains(where: GatePolicy.examBundleIDs.contains),
            settingsOpened: settingsOpened,
            frontmostBundleID: NSWorkspace.shared.frontmostApplication?.bundleIdentifier))
    }

    func apply() {
        let nextStep = SetupStep.next(settings: server.effectiveSettings, administrator: administrator,
                                      screenRecording: permissionGranted, location: location.status)
        let nextLock = lock.flatMap {
            $0.applies(administrator: administrator, settings: server.effectiveSettings) ? $0 : nil
        }
        if nextStep != step || nextLock != shownLock {
            // The windows show one message, so start over.
            step = nextStep
            shownLock = nextLock
            settingsOpened = false
            if !windows.isEmpty { closeWindows() }
        }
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
            takeKeyboard()
            if NSApp.keyWindow == nil { windows.first?.makeKeyAndOrderFront(nil) }
            // Command-Tab, the Dock and Force Quit are off. Log Out, Restart
            // and Shut Down stay available on purpose.
            NSApp.presentationOptions = [.hideDock, .hideMenuBar, .disableProcessSwitching, .disableForceQuit,
                                         .disableHideApplication]
        case .behindSettings:
            if windows.isEmpty { openWindows() }
            NSApp.presentationOptions = []
            setLevel(NSWindow.Level(rawValue: NSWindow.Level.normal.rawValue - 1))
        }
        if changed { onChange?() }
    }

    /// Makes ClassGuard the active app, so that typing doesn't reach the app
    /// behind the pop-up. macOS can refuse that to an app nobody clicked, but
    /// not when the app is opened, as from Finder.
    private func takeKeyboard() {
        guard !NSApp.isActive else { triedToActivate = false; return }
        let me = NSRunningApplication.current
        // Only when macOS knows this copy as running. Otherwise it would start another.
        if triedToActivate, let bundle = me.bundleURL, let id = me.bundleIdentifier,
           NSRunningApplication.runningApplications(withBundleIdentifier: id) == [me] {
            let configuration = NSWorkspace.OpenConfiguration()
            configuration.activates = true
            configuration.addsToRecentItems = false
            NSWorkspace.shared.openApplication(at: bundle, configuration: configuration)
        }
        triedToActivate = true
        NSApp.activate(ignoringOtherApps: true)
    }

    private func setLevel(_ level: NSWindow.Level) {
        for window in windows where window.level != level {
            window.level = level
            window.orderFrontRegardless()
        }
    }

    private func openWindows() {
        guard let text = coverText() else { return }
        for screen in NSScreen.screens {
            let window = GateWindow(contentRect: screen.frame, styleMask: .borderless, backing: .buffered, defer: false)
            window.isReleasedWhenClosed = false
            window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
            window.title = "ClassGuard"
            let view = GateView(frame: NSRect(origin: .zero, size: screen.frame.size), text: text)
            view.onContinue = { [weak self] in self?.startStep() }
            view.onUnlock = { [weak self] in self?.unlock($0) ?? false }
            window.contentView = view
            window.setFrame(screen.frame, display: true)
            window.orderFrontRegardless()
            windows.append(window)
        }
    }

    private func coverText() -> CoverText? {
        if let shownLock { return CoverText(lockedWith: shownLock.message) }
        return step.map {
            CoverText(step: $0, organization: server.effectiveSettings.organizationName, needsAdministrator: !Config.hasProfile,
                      alwaysReporting: server.settings?.locationEvery != nil)
        }
    }

    /// Whether a teacher's blocks count for whoever is using this Mac now.
    var isExempt: Bool {
        guard let administrator else { return true }
        return (administrator && !server.effectiveSettings.gateAdministrators) || (pausedUntil ?? .distantPast) > Date()
    }

    private func closeWindows() {
        NSApp.presentationOptions = []
        windows.forEach { $0.close() }
        windows.removeAll()
    }

    private func rebuildWindows() {
        // Hiding the Dock and menu bar also counts as a change of the screens.
        // Starting over for that would change them again, without end.
        guard !windows.isEmpty, windows.map(\.frame) != NSScreen.screens.map(\.frame) else { return }
        closeWindows()
        apply()
    }

    private func startStep() {
        // A second press means macOS never showed its question.
        let pressedBefore = settingsOpened
        settingsOpened = true
        // Get other apps out of the way, so only Settings is above the pop-up.
        NSWorkspace.shared.hideOtherApplications()
        NSApp.presentationOptions = []
        setLevel(NSWindow.Level(rawValue: NSWindow.Level.normal.rawValue - 1))
        switch step {
        case .askLocation where !pressedBefore:
            location.requestPermission()
        case .askLocation, .turnOnLocation:
            openPrivacySettings("Privacy_LocationServices")
        case .screenRecording:
            // Adds ClassGuard to the Screen Recording list the first time.
            _ = CGRequestScreenCaptureAccess()
            openPrivacySettings("Privacy_ScreenCapture")
        case nil:
            break
        }
    }

    private func openPrivacySettings(_ page: String) {
        if let url = URL(string: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?\(page)") {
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
