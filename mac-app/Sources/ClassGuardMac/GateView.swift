import AppKit
import ClassGuardCore

/// The pop-up's contents.
@MainActor
final class GateView: NSView {
    var onTurnOn: ((SetupStep) -> Void)?
    /// Returns what to say when the code didn't work.
    var onCode: ((String) -> String?)?

    private var hasDefaultButton = false
    private var pictures: [NSView] = []
    private let codeField = NSSecureTextField()
    private let codeMessage = NSTextField(labelWithString: "")

    init(frame: NSRect, text: CoverText) {
        super.init(frame: frame)
        wantsLayer = true
        layer?.backgroundColor = NSColor(srgbRed: 0.06, green: 0.10, blue: 0.18, alpha: 1).cgColor
        appearance = NSAppearance(named: .darkAqua)
        build(text)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not used") }

    private func label(_ text: String, size: CGFloat, weight: NSFont.Weight = .regular,
                       color: NSColor = .white) -> NSTextField {
        let field = NSTextField(wrappingLabelWithString: text)
        field.font = .systemFont(ofSize: size, weight: weight)
        field.textColor = color
        field.isSelectable = false
        field.preferredMaxLayoutWidth = 620
        return field
    }

    private func build(_ text: CoverText) {
        let title = label(text.title, size: 34, weight: .bold)
        let why = label(text.why, size: text.isLock ? 24 : 17, color: NSColor(white: 0.85, alpha: 1))

        let logo = NSImage(named: "logo").map { plate($0, height: text.isLock ? 96 : 52) } ?? NSView()

        let checklist = NSStackView(views: text.rows.map(row))
        checklist.orientation = .vertical
        checklist.alignment = .leading
        checklist.spacing = 12
        checklist.isHidden = text.rows.isEmpty

        let done = label(text.ending,
                         size: 14, color: NSColor(white: 0.7, alpha: 1))

        done.isHidden = text.ending.isEmpty

        // The only button on a locked Mac. Setup has none for the code, so that
        // students see only what they have to do (see performKeyEquivalent).
        let teacher = NSButton(title: "Teacher Override", target: self, action: #selector(useCode))
        teacher.bezelStyle = .rounded
        teacher.controlSize = .large
        teacher.font = .systemFont(ofSize: 15, weight: .semibold)
        teacher.isHidden = !text.isLock

        codeField.placeholderString = "Your override code"
        codeField.setAccessibilityLabel("Your override code")
        codeField.target = self
        codeField.action = #selector(useCode)
        codeField.font = .systemFont(ofSize: 15)
        codeField.widthAnchor.constraint(equalToConstant: 260).isActive = true
        codeField.isHidden = true
        codeMessage.font = .systemFont(ofSize: 14)
        codeMessage.isHidden = true

        let stack = NSStackView(views: [logo, title, why, checklist, done, codeField, codeMessage, teacher])
        stack.orientation = .vertical
        // A teacher's lock is a message to read, and setup is a list to go through.
        stack.alignment = text.isLock ? .centerX : .leading
        if text.isLock { for words in [title, why, done, codeMessage] { words.alignment = .center } }
        stack.spacing = 22
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: centerYAnchor),
            stack.widthAnchor.constraint(equalToConstant: 620),
        ])
        // A small or zoomed display: first do without the picture, then without the logo.
        for extra in pictures + [logo] where stack.fittingSize.height > bounds.height - 48 { extra.isHidden = true }
    }

    /// The logo is made for a light background.
    private func plate(_ logo: NSImage, height: CGFloat) -> NSView {
        let picture = NSImageView(image: logo)
        picture.imageScaling = .scaleProportionallyUpOrDown
        picture.setAccessibilityElement(false)
        picture.translatesAutoresizingMaskIntoConstraints = false
        let plate = NSView()
        plate.wantsLayer = true
        plate.layer?.backgroundColor = NSColor.white.cgColor
        plate.layer?.cornerRadius = 12
        plate.addSubview(picture)
        NSLayoutConstraint.activate([
            picture.heightAnchor.constraint(equalToConstant: height),
            picture.widthAnchor.constraint(equalToConstant: height * logo.size.width / logo.size.height),
            picture.centerXAnchor.constraint(equalTo: plate.centerXAnchor),
            picture.centerYAnchor.constraint(equalTo: plate.centerYAnchor),
            plate.widthAnchor.constraint(equalTo: picture.widthAnchor, constant: 20),
            plate.heightAnchor.constraint(equalTo: picture.heightAnchor, constant: 16),
        ])
        return plate
    }

    /// A green check mark when it's on, or a button that opens the setting.
    private func row(_ row: CoverText.Row) -> NSView {
        let symbol = NSImage(systemSymbolName: row.missing == nil ? "checkmark.circle.fill" : "circle",
                             accessibilityDescription: row.missing == nil ? "Done" : "Not done yet")
        let mark = NSImageView(image: symbol?.withSymbolConfiguration(.init(pointSize: 26, weight: .medium)) ?? NSImage())
        mark.contentTintColor = row.missing == nil ? .systemGreen : NSColor(white: 0.6, alpha: 1)
        mark.widthAnchor.constraint(equalToConstant: 34).isActive = true

        let texts = [label(row.name, size: 18, weight: .semibold), label(row.reason, size: 14, color: NSColor(white: 0.75, alpha: 1))]
        for text in texts { text.preferredMaxLayoutWidth = 370 }
        let words = NSStackView(views: texts)
        words.orientation = .vertical
        words.alignment = .leading
        words.spacing = 4
        words.widthAnchor.constraint(equalToConstant: 370).isActive = true

        let end: NSView
        if let step = row.missing {
            let button = TurnOnButton(title: row.button, target: self, action: #selector(pressTurnOn))
            button.step = step
            button.bezelStyle = .rounded
            button.controlSize = .large
            button.font = .systemFont(ofSize: 15, weight: .semibold)
            button.setAccessibilityLabel("\(row.button) for \(row.name)")
            if !hasDefaultButton { button.keyEquivalent = "\r"; hasDefaultButton = true }
            end = button
        } else {
            end = label("On", size: 16, weight: .semibold, color: .systemGreen)
        }
        let line = NSStackView(views: [mark, words, NSView(), end])
        line.distribution = .fill
        line.spacing = 12
        line.alignment = .centerY
        line.widthAnchor.constraint(equalToConstant: 588).isActive = true

        // The steps are only under the one to do now.
        let box = NSStackView(views: [line])
        if !row.steps.isEmpty {
            let steps = NSStackView(views: [StepList(row.steps, width: 540)])
            steps.orientation = .vertical
            steps.alignment = .leading
            steps.spacing = 12
            steps.edgeInsets = NSEdgeInsets(top: 0, left: 46, bottom: 0, right: 0)
            if row.showsSwitch {
                let picture = SwitchPicture(width: 360)
                steps.addArrangedSubview(picture)
                pictures.append(picture)
            }
            box.addArrangedSubview(steps)
        }
        box.orientation = .vertical
        box.alignment = .leading
        box.spacing = 12
        box.edgeInsets = NSEdgeInsets(top: 14, left: 16, bottom: 14, right: 16)
        box.wantsLayer = true
        box.layer?.backgroundColor = NSColor(white: 1, alpha: row.steps.isEmpty ? 0.07 : 0.13).cgColor
        box.layer?.cornerRadius = 12
        box.widthAnchor.constraint(equalToConstant: 620).isActive = true
        return box
    }

    @objc private func pressTurnOn(_ sender: TurnOnButton) {
        if let step = sender.step { onTurnOn?(step) }
    }

    /// Shows the field for a staff member's own code.
    func showCode() {
        codeField.isHidden = false
        say("Type your override code, then press Return.", color: NSColor(white: 0.85, alpha: 1))
        window?.makeFirstResponder(codeField)
    }

    @objc private func useCode() {
        let code = codeField.stringValue
        guard !codeField.isHidden else { return showCode() }
        guard !code.isEmpty else { window?.makeFirstResponder(codeField); return }
        codeField.stringValue = ""
        if let problem = onCode?(code) { say(problem, color: .systemOrange) }
    }

    private func say(_ message: String, color: NSColor) {
        codeMessage.stringValue = message
        codeMessage.textColor = color
        codeMessage.isHidden = false
    }

    /// Control-Option-Command-U shows the field on the setup screen too, for
    /// tech staff at a Mac where a permission can't be turned on.
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        if event.modifierFlags.intersection([.control, .option, .command, .shift]) == [.control, .option, .command],
           event.charactersIgnoringModifiers?.lowercased() == "u" {
            showCode()
            return true
        }
        return super.performKeyEquivalent(with: event)
    }
}

private final class TurnOnButton: NSButton {
    var step: SetupStep?
}

/// The words on the screen, for the setup checklist and for a teacher's lock.
struct CoverText: Equatable {
    struct Row: Equatable {
        let name: String
        let reason: String
        var steps: [String] = []
        var button = ""
        /// Shows what the switch looks like in System Settings.
        var showsSwitch = false
        let missing: SetupStep?
    }

    let title: String
    let why: String
    var rows: [Row] = []
    var isFinished = false
    var isLock = false
    let ending: String

    init(lockedBy name: String?, message: String?) {
        title = "\(name ?? "Your teacher") has locked your screen"
        why = message ?? "Please look up and give them your attention."
        ending = "It unlocks by itself when your teacher is ready. Your work is still open."
        isLock = true
    }

    init(items: [SetupItem], organization: String, needsAdministrator: Bool, alwaysReporting: Bool, isFinished: Bool) {
        rows = items.map { item in
            let name, reason: String
            switch item.kind {
            case .screenRecording:
                name = "Screen Recording"
                reason = "Lets teachers see this screen during class."
            case .location:
                name = "Location"
                // Students are told plainly which of the two their school chose.
                reason = alwaysReporting ? "Lets \(organization) see where this Mac is, and find it if it's lost."
                                         : "Lets \(organization) find this Mac if it's marked lost."
            case .siteFilter:
                name = "Website Filter"
                reason = "Checks websites in every app."
            }
            guard let missing = item.missing else { return Row(name: name, reason: reason, missing: nil) }
            var row = Row(name: name, reason: reason, button: missing == .askLocation ? "Turn On" : "Open Settings", missing: missing)
            // Only under the first one. The next one opens up when it's on.
            guard missing == items.compactMap(\.missing).first else { return row }
            switch missing {
            case .screenRecording:
                row.showsSwitch = true
                row.steps = ["Click Open Settings. A list called Screen & System Audio Recording opens.",
                             "Find ClassGuard in the list. It has a blue shield.",
                             "Click the switch next to it to turn it on.",
                             "If the Mac asks, click Quit & Reopen. This screen comes back by itself."]
            case .turnOnLocation:
                row.showsSwitch = true
                row.steps = ["Click Open Settings. A list called Location Services opens.",
                             "Find ClassGuard in the list. It has a blue shield.",
                             "Click the switch next to it to turn it on."]
            case .askLocation:
                row.steps = ["Click Turn On.", "The Mac asks if ClassGuard may use your location. Click Allow.",
                             "If the Mac doesn't ask, click Turn On again."]
            case .allowFilter:
                row.steps = ["Your school's tech staff can allow this. You can use this Mac without it."]
            }
            return row
        }
        let missing = items.compactMap(\.missing)
        if isFinished {
            title = "You're all set"
            why = "Thank you. This Mac is ready to use."
            ending = ""
            self.isFinished = true
            return
        }
        title = "Finish setting up this Mac"
        why = "\(organization) needs these turned on. Each one gets a green check mark when it's on. "
            + "Then this screen goes away."
        // Without the profile, macOS wants an administrator to approve Screen Recording.
        ending = missing.contains(.turnOnLocation) || (needsAdministrator && missing.contains(.screenRecording))
            ? "If the Mac asks for an administrator, get help from your school's tech staff."
            : ""
    }
}

/// A drawing of the row the student is looking for in System Settings.
@MainActor
final class SwitchPicture: NSView {
    private let width: CGFloat

    init(width: CGFloat) {
        self.width = width
        super.init(frame: NSRect(x: 0, y: 0, width: width, height: 56))
        widthAnchor.constraint(equalToConstant: width).isActive = true
        heightAnchor.constraint(equalToConstant: 56).isActive = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not used") }

    override var intrinsicContentSize: NSSize { NSSize(width: width, height: 56) }
    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityRole() -> NSAccessibility.Role? { .image }
    override func accessibilityLabel() -> String? { "Picture of the ClassGuard switch turned on in System Settings" }

    override func draw(_ dirtyRect: NSRect) {
        NSColor(white: 0.22, alpha: 1).setFill()
        NSBezierPath(roundedRect: bounds, xRadius: 10, yRadius: 10).fill()
        NSImage(named: "AppIcon")?.draw(in: NSRect(x: 12, y: 10, width: 36, height: 36))
        ("ClassGuard" as NSString).draw(at: NSPoint(x: 58, y: 18), withAttributes: [
            .font: NSFont.systemFont(ofSize: 15, weight: .medium), .foregroundColor: NSColor.white,
        ])
        // The color this Mac's own switches have.
        NSColor.controlAccentColor.setFill()
        NSBezierPath(roundedRect: NSRect(x: bounds.maxX - 60, y: 15, width: 44, height: 26), xRadius: 13, yRadius: 13).fill()
        NSColor.white.setFill()
        NSBezierPath(ovalIn: NSRect(x: bounds.maxX - 40, y: 17, width: 22, height: 22)).fill()
    }
}
