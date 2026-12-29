import AppKit

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let server = ServerClient()
    private let location = LocationReporter()
    private lazy var gate = GateController(server: server, location: location)
    private let blocker = AppBlocker()
    private let appUse = AppUseRecorder()
    private var statusItem: NSStatusItem?

    func applicationDidFinishLaunching(_ notification: Notification) {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item.button?.title = "CG Test"
        let menu = NSMenu()
        menu.delegate = self
        item.menu = menu
        statusItem = item
        blocker.start()
        server.screenRecording = { [weak self] in self?.gate.permissionGranted }
        server.location = location
        server.appUse = appUse
        appUse.start()
        server.onSettings = { [weak self] in
            guard let self else { return }
            location.apply(every: server.settings?.locationEvery)
            gate.apply()
        }
        location.onStatus = { [weak self] in
            self?.gate.apply()
            self?.server.checkIn()
        }
        location.onLocation = { [weak self] in self?.server.checkIn() }
        gate.onChange = { [weak self] in self?.server.checkIn() }
        gate.start()
        server.start()
    }

    // Rebuilt each time it opens, so it always shows the current state.
    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        let permission = gate.permissionGranted.map { $0 ? "On" : "Off" } ?? "Checking"
        menu.addItem(withTitle: "Screen Recording: \(permission)", action: nil, keyEquivalent: "")
        menu.addItem(withTitle: "Location: \(locationStatus)", action: nil, keyEquivalent: "")
        // Never report where someone is without saying so.
        if server.settings?.locationEvery != nil {
            let school = server.effectiveSettings.organizationName
            menu.addItem(withTitle: server.settings?.isLost == true
                         ? "Marked lost: \(school) can see where this Mac is"
                         : "\(school) can see where this Mac is", action: nil, keyEquivalent: "")
        }
        if appUse.isOn {
            menu.addItem(withTitle: "\(server.effectiveSettings.organizationName) can see which apps are used",
                         action: nil, keyEquivalent: "")
        }
        let settings = server.effectiveSettings
        menu.addItem(withTitle: "Pop-up: \(settings.gateEnabled || settings.gateLocation ? "On" : "Off")",
                     action: nil, keyEquivalent: "")
        menu.addItem(withTitle: "Server: \(serverStatus)", action: nil, keyEquivalent: "")
        menu.addItem(.separator())
        menu.addItem(withTitle: "Take test capture", action: #selector(capture), keyEquivalent: "").target = self

        let blockItem = NSMenuItem(title: "Block an app for 5 minutes", action: nil, keyEquivalent: "")
        let apps = NSMenu()
        for app in blocker.blockableApps() {
            let entry = NSMenuItem(title: app.localizedName ?? "Unknown app", action: #selector(block(_:)), keyEquivalent: "")
            entry.target = self
            entry.representedObject = app
            apps.addItem(entry)
        }
        if apps.items.isEmpty { apps.addItem(withTitle: "Open an app first", action: nil, keyEquivalent: "") }
        blockItem.submenu = apps
        menu.addItem(blockItem)
        if blocker.hasActiveBlocks {
            menu.addItem(withTitle: "Unblock all apps", action: #selector(unblock), keyEquivalent: "").target = self
        }
    }

    private var locationStatus: String {
        switch location.status {
        case .granted: return "On"
        case .denied, .notAsked: return "Off"
        case .servicesOff: return "Off for this Mac"
        case nil: return "Checking"
        }
    }

    private var serverStatus: String {
        switch server.status {
        case .notSetUp: return "Not set up"
        case .connecting: return "Connecting"
        case .connected: return "Connected"
        case .failed(let reason): return reason
        }
    }

    @objc private func capture() {
        Task { @MainActor in
            do {
                let files = try await ScreenCapture.captureAll()
                NSWorkspace.shared.activateFileViewerSelecting(files)
            } catch {
                let alert = NSAlert()
                alert.messageText = "The test capture did not work"
                alert.informativeText = error.localizedDescription
                NSApp.activate(ignoringOtherApps: true)
                alert.runModal()
            }
        }
    }

    @objc private func block(_ sender: NSMenuItem) {
        guard let app = sender.representedObject as? NSRunningApplication else { return }
        blocker.block(app, minutes: 5)
    }

    @objc private func unblock() { blocker.unblockAll() }
}
