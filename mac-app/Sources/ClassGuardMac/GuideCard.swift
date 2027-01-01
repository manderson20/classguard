import AppKit
import ClassGuardCore

/// The steps again, on a small card beside System Settings, because Settings
/// covers the ones on the setup screen.
@MainActor
final class GuideCard {
    private var panel: NSPanel?
    private var shown: CoverText.Row?

    func show(_ row: CoverText.Row, on screen: NSScreen?) {
        guard let screen else { return hide() }
        if row != shown {
            hide()
            let view = Self.view(for: row)
            let panel = NSPanel(contentRect: NSRect(origin: .zero, size: view.fittingSize),
                                styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
            panel.isReleasedWhenClosed = false
            panel.level = .floating
            panel.hidesOnDeactivate = false
            panel.isOpaque = false
            panel.backgroundColor = .clear
            panel.hasShadow = true
            panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
            panel.title = "ClassGuard"
            panel.contentView = view
            self.panel = panel
            shown = row
        }
        guard let panel else { return }
        let origin = GuidePlacement.origin(card: panel.frame.size, settings: Self.settingsFrame, screen: screen.visibleFrame)
        if panel.frame.origin != origin { panel.setFrameOrigin(origin) }
        if !panel.isVisible { panel.orderFrontRegardless() }
    }

    func hide() {
        panel?.close()
        panel = nil
        shown = nil
    }

    /// Without the first step, which opened System Settings.
    static func view(for row: CoverText.Row) -> NSView {
        let width: CGFloat = 300
        let title = NSTextField(labelWithString: row.name)
        title.font = .systemFont(ofSize: 18, weight: .bold)
        let stack = NSStackView(views: [title, StepList(Array(row.steps.dropFirst()), width: width)])
        if row.showsSwitch { stack.addArrangedSubview(SwitchPicture(width: width)) }
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 12
        stack.edgeInsets = NSEdgeInsets(top: 18, left: 18, bottom: 18, right: 18)
        stack.appearance = NSAppearance(named: .darkAqua)
        stack.wantsLayer = true
        stack.layer?.backgroundColor = NSColor(srgbRed: 0.06, green: 0.10, blue: 0.18, alpha: 1).cgColor
        stack.layer?.cornerRadius = 14
        stack.layer?.borderWidth = 1
        stack.layer?.borderColor = NSColor(white: 1, alpha: 0.25).cgColor
        return stack
    }

    /// The largest System Settings window. macOS tells every app where windows
    /// are, but not what they show.
    private static var settingsFrame: CGRect? {
        let running = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.systempreferences")
        guard let id = running.first?.processIdentifier, let main = NSScreen.screens.first,
              let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
                as? [[String: Any]] else { return nil }
        let frames = windows.compactMap { window -> CGRect? in
            guard window[kCGWindowOwnerPID as String] as? pid_t == id, window[kCGWindowLayer as String] as? Int == 0,
                  let bounds = window[kCGWindowBounds as String] as? NSDictionary else { return nil }
            return CGRect(dictionaryRepresentation: bounds)
        }
        guard let largest = frames.max(by: { $0.width * $0.height < $1.width * $1.height }) else { return nil }
        // These count from the top of the main display.
        return CGRect(x: largest.minX, y: main.frame.maxY - largest.maxY, width: largest.width, height: largest.height)
    }
}

/// Numbered steps.
@MainActor
final class StepList: NSStackView {
    init(_ steps: [String], width: CGFloat) {
        super.init(frame: .zero)
        orientation = .vertical
        alignment = .leading
        spacing = 7
        for (index, step) in steps.enumerated() {
            let number = NSTextField(labelWithString: "\(index + 1).")
            number.font = .systemFont(ofSize: 15, weight: .bold)
            number.textColor = .white
            number.widthAnchor.constraint(equalToConstant: 20).isActive = true
            let text = NSTextField(wrappingLabelWithString: step)
            text.font = .systemFont(ofSize: 15)
            text.textColor = .white
            text.isSelectable = false
            text.preferredMaxLayoutWidth = width - 26
            text.widthAnchor.constraint(equalToConstant: width - 26).isActive = true
            let line = NSStackView(views: [number, text])
            line.alignment = .firstBaseline
            line.spacing = 6
            addArrangedSubview(line)
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not used") }
}
