import AppKit
import ClassGuardCore

let arguments = CommandLine.arguments

// The updater runs this to check that a new version starts at all.
if arguments.contains(UpdateStatus.versionArgument) {
    print(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")
    exit(0)
}

if arguments.contains(Permission.checkArgument) { Permission.runCheckAndExit() }

MainActor.assumeIsolated {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)

    // Draws the pop-up to a PNG without showing it, for review and CI. Add
    // "location", "location-settings" or "lock" after the file for those.
    if let index = arguments.firstIndex(of: "--render-preview"), arguments.count > index + 1 {
        let steps: [String: SetupStep] = ["location": .askLocation, "location-settings": .turnOnLocation]
        let view = GateView(frame: NSRect(x: 0, y: 0, width: 1440, height: 900),
                            text: arguments.last == "lock" ? CoverText(lockedWith: nil) : CoverText(
                                step: arguments.last.flatMap { steps[$0] } ?? .screenRecording,
                                organization: "Example School", needsAdministrator: false, alwaysReporting: false))
        let window = NSWindow(contentRect: view.frame, styleMask: .borderless, backing: .buffered, defer: false)
        window.contentView = view
        view.layoutSubtreeIfNeeded()
        guard let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { exit(1) }
        view.cacheDisplay(in: view.bounds, to: bitmap)
        guard let png = bitmap.representation(using: .png, properties: [:]),
              (try? png.write(to: URL(fileURLWithPath: arguments[index + 1]))) != nil else { exit(1) }
        exit(0)
    }

    if arguments.contains(SiteFilterInstaller.removeArgument) {
        let installer = SiteFilterInstaller()
        installer.removeAndExit()
        withExtendedLifetime(installer) { app.run() }
    }

    let delegate = AppDelegate()
    app.delegate = delegate
    withExtendedLifetime(delegate) { app.run() }
}
