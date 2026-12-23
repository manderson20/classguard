import AppKit

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let server = ServerClient()
    private lazy var gate = GateController(server: server)
    private let blocker = AppBlocker()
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
        server.onSettings = { [weak self] in self?.gate.apply() }
        gate.onChange = { [weak self] in self?.server.checkIn() }
        gate.start()
        server.start()
    }

    // Rebuilt each time it opens, so it always shows the current state.
    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        let permission = gate.permissionGranted.map { $0 ? "On" : "Off" } ?? "Checking"
        menu.addItem(withTitle: "Screen Recording: \(permission)", action: nil, keyEquivalent: "")
        menu.addItem(withTitle: "Pop-up: \(server.effectiveSettings.gateEnabled ? "On" : "Off")",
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
