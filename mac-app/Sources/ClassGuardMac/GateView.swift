import AppKit
import ClassGuardCore

/// The pop-up's contents.
@MainActor
final class GateView: NSView {
    var onTurnOn: ((SetupStep) -> Void)?
    var onUnlock: ((String) -> Bool)?

    private var hasDefaultButton = false
    private let codeField = NSSecureTextField()
    private let codeRow = NSStackView()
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
        let why = label(text.why, size: 17, color: NSColor(white: 0.85, alpha: 1))

        let example = label("Look for this in System Settings:", size: 14, color: NSColor(white: 0.7, alpha: 1))
        let picture = NSStackView(views: [example, SwitchPicture()])
        picture.orientation = .vertical
        picture.alignment = .leading
        picture.spacing = 8
        picture.isHidden = !text.showsSwitch

        let checklist = NSStackView(views: text.rows.map(row))
        checklist.orientation = .vertical
        checklist.alignment = .leading
        checklist.spacing = 12
        checklist.isHidden = text.rows.isEmpty

        let done = label(text.ending,
                         size: 14, color: NSColor(white: 0.7, alpha: 1))

        done.isHidden = text.ending.isEmpty

        let staff = NSButton(title: "Staff unlock", target: self, action: #selector(showCode))
        staff.isBordered = false
        staff.isHidden = text.isFinished
        staff.contentTintColor = NSColor(white: 0.7, alpha: 1)

        codeField.placeholderString = "Unlock code"
        codeField.setAccessibilityLabel("Staff unlock code")
        codeField.target = self
        codeField.action = #selector(submitCode)
        codeField.widthAnchor.constraint(equalToConstant: 220).isActive = true
        codeRow.addArrangedSubview(codeField)
        codeRow.addArrangedSubview(NSButton(title: "Unlock for 1 hour", target: self, action: #selector(submitCode)))
        codeRow.isHidden = true
        codeMessage.textColor = .systemOrange
        codeMessage.isHidden = true

        let stack = NSStackView(views: [title, why, checklist, picture, done, staff, codeRow, codeMessage])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 22
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: centerYAnchor),
            stack.widthAnchor.constraint(equalToConstant: 620),
        ])
    }

    /// A green check mark when it's on, or a button that opens the setting.
    private func row(_ row: CoverText.Row) -> NSView {
        let symbol = NSImage(systemSymbolName: row.missing == nil ? "checkmark.circle.fill" : "circle",
                             accessibilityDescription: row.missing == nil ? "Done" : "Not done yet")
        let mark = NSImageView(image: symbol?.withSymbolConfiguration(.init(pointSize: 26, weight: .medium)) ?? NSImage())
        mark.contentTintColor = row.missing == nil ? .systemGreen : NSColor(white: 0.6, alpha: 1)
        mark.widthAnchor.constraint(equalToConstant: 34).isActive = true

        let texts = [label(row.name, size: 18, weight: .semibold), label(row.reason, size: 14, color: NSColor(white: 0.75, alpha: 1))]
            + (row.missing == nil ? [] : [label(row.instruction, size: 15)])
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
        line.edgeInsets = NSEdgeInsets(top: 0, left: 16, bottom: 0, right: 16)
        // Centered rows ignore the top and bottom insets.
        line.heightAnchor.constraint(equalTo: words.heightAnchor, constant: 28).isActive = true
        line.wantsLayer = true
        line.layer?.backgroundColor = NSColor(white: 1, alpha: 0.07).cgColor
        line.layer?.cornerRadius = 12
        line.widthAnchor.constraint(equalToConstant: 620).isActive = true
        return line
    }

    @objc private func pressTurnOn(_ sender: TurnOnButton) {
        if let step = sender.step { onTurnOn?(step) }
    }

    @objc private func showCode() {
        codeRow.isHidden.toggle()
        codeMessage.isHidden = true
        if !codeRow.isHidden { window?.makeFirstResponder(codeField) }
    }

    @objc private func submitCode() {
        let accepted = onUnlock?(codeField.stringValue) ?? false
        codeField.stringValue = ""
        codeMessage.stringValue = accepted ? "" : "That code is not right."
        codeMessage.isHidden = accepted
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
        var instruction = ""
        var button = ""
        let missing: SetupStep?
    }

    let title: String
    let why: String
    var rows: [Row] = []
    var showsSwitch = false
    var isFinished = false
    let ending: String

    init(lockedWith message: String?) {
        title = message ?? "Your teacher has locked this Mac"
        why = message == nil ? "Please look up and listen." : "Your teacher has locked this Mac."
        ending = "It unlocks by itself when your teacher is ready. Your work is still open."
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
                name = "Website filter"
                reason = "Checks websites in every app."
            }
            let useSwitch = "Turn on the switch next to ClassGuard."
            switch item.missing {
            case nil:
                return Row(name: name, reason: reason, missing: nil)
            case .screenRecording, .turnOnLocation:
                return Row(name: name, reason: reason, instruction: useSwitch, button: "Open Settings", missing: item.missing)
            case .askLocation:
                return Row(name: name, reason: reason, instruction: "When the Mac asks about your location, click Allow. "
                           + "If it doesn't ask, click Turn On again.", button: "Turn On", missing: item.missing)
            case .allowFilter:
                return Row(name: name, reason: reason, instruction: "Your school's tech staff can allow this. "
                           + "You can use this Mac without it.", button: "Open Settings", missing: item.missing)
            }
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
        why = "\(organization) needs these turned on for ClassGuard. Each one gets a green check mark when it's on, "
            + "and then you can use this Mac."
        showsSwitch = missing.contains(.screenRecording) || missing.contains(.turnOnLocation)
        // Without the profile, macOS wants an administrator to approve Screen Recording.
        ending = missing.contains(.turnOnLocation) || (needsAdministrator && missing.contains(.screenRecording))
            ? "If the Mac asks for an administrator, get help from your school's tech staff."
            : missing.contains(.screenRecording) ? "If the Mac asks, choose Quit & Reopen." : ""
    }
}

/// A drawing of the row the student is looking for in System Settings.
@MainActor
private final class SwitchPicture: NSView {
    override var intrinsicContentSize: NSSize { NSSize(width: 620, height: 64) }
    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityRole() -> NSAccessibility.Role? { .image }
    override func accessibilityLabel() -> String? { "Picture of the ClassGuard switch turned on in System Settings" }

    override func draw(_ dirtyRect: NSRect) {
        NSColor(white: 0.2, alpha: 1).setFill()
        NSBezierPath(roundedRect: bounds, xRadius: 12, yRadius: 12).fill()

        NSColor.systemTeal.setFill()
        NSBezierPath(roundedRect: NSRect(x: 18, y: 16, width: 32, height: 32), xRadius: 8, yRadius: 8).fill()
        ("ClassGuard" as NSString).draw(at: NSPoint(x: 64, y: 21), withAttributes: [
            .font: NSFont.systemFont(ofSize: 17, weight: .medium), .foregroundColor: NSColor.white,
        ])

        NSColor.systemGreen.setFill()
        NSBezierPath(roundedRect: NSRect(x: bounds.maxX - 68, y: 18, width: 48, height: 28), xRadius: 14, yRadius: 14).fill()
        NSColor.white.setFill()
        NSBezierPath(ovalIn: NSRect(x: bounds.maxX - 45, y: 20, width: 24, height: 24)).fill()
    }
}
