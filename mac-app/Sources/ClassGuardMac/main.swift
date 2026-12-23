import AppKit
import ClassGuardCore

let arguments = CommandLine.arguments

if arguments.contains(Permission.checkArgument) { Permission.runCheckAndExit() }

// Prints the value for UnlockCodeHash in the Mosyle profile.
if arguments.contains("--hash-code") {
    print("Unlock code (at least \(UnlockCode.minimumLength) characters):")
    guard let code = readLine(), code.count >= UnlockCode.minimumLength else {
        print("That code is too short.")
        exit(1)
    }
    print(UnlockCode.hash(code))
    exit(0)
}

MainActor.assumeIsolated {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)

    // Draws the pop-up to a PNG without showing it, for review and CI.
    if let index = arguments.firstIndex(of: "--render-preview"), arguments.count > index + 1 {
        let view = GateView(frame: NSRect(x: 0, y: 0, width: 1440, height: 900), organization: "Example School")
        let window = NSWindow(contentRect: view.frame, styleMask: .borderless, backing: .buffered, defer: false)
        window.contentView = view
        view.layoutSubtreeIfNeeded()
        guard let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { exit(1) }
        view.cacheDisplay(in: view.bounds, to: bitmap)
        guard let png = bitmap.representation(using: .png, properties: [:]),
              (try? png.write(to: URL(fileURLWithPath: arguments[index + 1]))) != nil else { exit(1) }
        exit(0)
    }

    let delegate = AppDelegate()
    app.delegate = delegate
    withExtendedLifetime(delegate) { app.run() }
}
