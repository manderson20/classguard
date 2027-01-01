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
    // "location", "location-settings", "done", "lock", "small" (a zoomed display) or
    // "card" (beside System Settings) after the file for those.
    if let index = arguments.firstIndex(of: "--render-preview"), arguments.count > index + 1 {
        let isLast = { (name: String) in arguments.last == name }
        let screen = SetupItem(.screenRecording, missing: ["location", "location-settings", "done"].contains(arguments.last) ? nil : .screenRecording)
        let place = SetupItem(.location, missing: isLast("done") ? nil : isLast("location-settings") ? .turnOnLocation : .askLocation)
        let text = isLast("lock") ? CoverText(lockedWith: nil) : CoverText(
            items: [screen, place, SetupItem(.siteFilter, missing: nil)], organization: "Example School",
            needsAdministrator: false, alwaysReporting: false, isFinished: isLast("done"))
        let size = isLast("small") ? NSSize(width: 1024, height: 665) : NSSize(width: 1440, height: 900)
        let school = isLast("location-settings") ? NSImage(systemSymbolName: "graduationcap.fill", accessibilityDescription: nil)?
            .withSymbolConfiguration(.init(pointSize: 60, weight: .regular).applying(.init(paletteColors: [.systemRed]))) : nil
        let view = isLast("card") ? GuideCard.view(for: text.rows[0])
            : GateView(frame: NSRect(origin: .zero, size: size), text: text, schoolLogo: school)
        if isLast("card") { view.frame.size = view.fittingSize }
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
