import AppKit
import ClassGuardCore

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let server = ServerClient()
    private let location = LocationReporter()
    private lazy var gate = GateController(server: server, location: location, siteFilter: siteFilter, overrides: overrides)
    private let overrides = OverrideReporter()
    private let blocker = AppBlocker()
    private let appUse = AppUseRecorder()
    private let siteFilter = SiteFilterInstaller()
    private lazy var live = LiveControl(server: server, gate: gate, blocker: blocker)
    private var statusItem: NSStatusItem?

    func applicationDidFinishLaunching(_ notification: Notification) {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        let menu = NSMenu()
        menu.delegate = self
        item.menu = menu
        statusItem = item
        showIcon()
        blocker.isExempt = { [weak self] in self?.gate.isExempt ?? true }
        blocker.start()
        live.onViewed = { [weak self] in
            self?.showIcon()
            DispatchQueue.main.asyncAfter(deadline: .now() + 16) { MainActor.assumeIsolated { self?.showIcon() } }
        }
        server.screenRecording = { [weak self] in self?.gate.permissionGranted }
        server.location = location
        server.appUse = appUse
        server.siteFilter = siteFilter
        appUse.start()
        server.onSettings = { [weak self] in
            guard let self else { return }
            location.apply(every: server.settings?.locationEvery)
            gate.apply()
            overrides.send()
        }
        location.onStatus = { [weak self] in
            self?.gate.apply()
            self?.server.checkIn()
        }
        location.onLocation = { [weak self] in self?.server.checkIn() }
        gate.onChange = { [weak self] in self?.server.checkIn() }
        siteFilter.onChange = { [weak self] in self?.gate.apply() }
        gate.start()
        server.start()
        live.start()
    }

    /// An eye while someone is looking at this screen, so it is never a secret.
    private func showIcon() {
        let viewed = live.isBeingViewed
        let image = viewed ? NSImage(systemSymbolName: "eye.fill", accessibilityDescription: nil) : NSImage(named: "mark")
        if !viewed, let image { image.size = NSSize(width: 16 * image.size.width / image.size.height, height: 16) }
        image?.accessibilityDescription = viewed ? "ClassHawk: your school is viewing this screen" : "ClassHawk"
        image?.isTemplate = true
        statusItem?.button?.image = image
        // In case the picture is missing, the menu must still be reachable.
        statusItem?.button?.title = image == nil ? "ClassHawk" : ""
    }

    // Rebuilt each time it opens, so it always shows the current state.
    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        let permission = gate.permissionGranted.map { $0 ? "On" : "Off" } ?? "Checking"
        addCheck("Screen Recording: \(permission)", isOn: gate.permissionGranted, turnOn: .screenRecording, to: menu)
        addCheck("Location: \(locationStatus)", isOn: location.status.map { $0 == .granted },
                 turnOn: location.status == .notAsked ? .askLocation : .turnOnLocation, to: menu)
        if let isLoaded = siteFilter.isLoaded {
            addCheck("Website Filter: \(isLoaded ? "On" : "Not allowed yet")", isOn: isLoaded, turnOn: .allowFilter, to: menu)
        }
        if siteFilter.needsRestart {
            menu.addItem(withTitle: "Restart this Mac when it suits you, to finish updating the website filter", action: nil, keyEquivalent: "")
        }
        // Never report where someone is without saying so.
        if server.settings?.locationEvery != nil {
            let school = server.effectiveSettings.organizationName
            menu.addItem(withTitle: server.settings?.isLost == true
                         ? "Marked lost: \(school) can see where this Mac is"
                         : "\(school) can see where this Mac is", action: nil, keyEquivalent: "")
        }
        if appUse.isOn {
            menu.addItem(withTitle: "\(server.effectiveSettings.organizationName) can see which apps are open and used, and when",
                         action: nil, keyEquivalent: "")
        }
        let settings = server.effectiveSettings
        menu.addItem(withTitle: "Setup screen: \(settings.gateEnabled || settings.gateLocation ? "On" : "Off")",
                     action: nil, keyEquivalent: "")
        menu.addItem(withTitle: "Server: \(serverStatus)", action: nil, keyEquivalent: "")
        if live.isBeingViewed {
            menu.addItem(withTitle: "\(settings.organizationName) is viewing this screen now", action: nil, keyEquivalent: "")
        }
        if blocker.hasActiveBlocks {
            menu.addItem(withTitle: "Your teacher has blocked some apps", action: nil, keyEquivalent: "")
        }
    }

    /// A green check mark, or an item that opens the setting.
    private func addCheck(_ title: String, isOn: Bool?, turnOn step: SetupStep, to menu: NSMenu) {
        let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        if isOn == true {
            item.image = NSImage(systemSymbolName: "checkmark.circle.fill", accessibilityDescription: "Done")?
                .withSymbolConfiguration(.init(paletteColors: [.white, .systemGreen]))
        } else if isOn == false {
            item.title += " (open settings)"
            item.image = NSImage(systemSymbolName: "circle", accessibilityDescription: "Not done yet")
            item.action = #selector(openSetting)
            item.target = self
            item.representedObject = step
        }
        menu.addItem(item)
    }

    @objc private func openSetting(_ sender: NSMenuItem) {
        if let step = sender.representedObject as? SetupStep { gate.open(step) }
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
}
