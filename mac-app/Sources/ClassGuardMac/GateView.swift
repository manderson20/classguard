import AppKit
import ClassGuardCore

/// The pop-up's contents.
@MainActor
final class GateView: NSView {
    var onContinue: (() -> Void)?
    var onUnlock: ((String) -> Bool)?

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

        let example = label("When you're done, it should look like this:", size: 14, color: NSColor(white: 0.7, alpha: 1))
        let picture = NSStackView(views: [example, SwitchPicture()])
        picture.orientation = .vertical
        picture.alignment = .leading
        picture.spacing = 8
        picture.isHidden = !text.showsSwitch

        let steps = NSStackView(views: text.steps.enumerated().map { step($0.offset + 1, $0.element) })
        steps.orientation = .vertical
        steps.alignment = .leading
        steps.spacing = 14

        let open = NSButton(title: text.button, target: self, action: #selector(pressContinue))
        open.bezelStyle = .rounded
        open.controlSize = .large
        open.font = .systemFont(ofSize: 17, weight: .semibold)
        open.keyEquivalent = "\r"
        open.isHidden = text.button.isEmpty
        steps.isHidden = text.steps.isEmpty

        let done = label(text.ending,
                         size: 14, color: NSColor(white: 0.7, alpha: 1))

        let staff = NSButton(title: "Staff unlock", target: self, action: #selector(showCode))
        staff.isBordered = false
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

        let stack = NSStackView(views: [title, why, steps, picture, open, done, staff, codeRow, codeMessage])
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

    private func step(_ number: Int, _ text: String) -> NSView {
        let marker = label("\(number).", size: 18, weight: .bold, color: .systemTeal)
        marker.widthAnchor.constraint(equalToConstant: 22).isActive = true
        let body = label(text, size: 18)
        body.preferredMaxLayoutWidth = 580
        let row = NSStackView(views: [marker, body])
        row.spacing = 10
        row.alignment = .firstBaseline
        return row
    }

    @objc private func pressContinue() { onContinue?() }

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

/// The words on the screen, for each setup step and for a teacher's lock.
struct CoverText {
    var title = "Finish setting up this Mac"
    let why: String
    let steps: [String]
    let button: String
    var showsSwitch = true
    var ending = "This message goes away by itself a few seconds after you finish."

    init(lockedWith message: String?) {
        title = message ?? "Your teacher has locked this Mac"
        why = message == nil ? "Please look up and listen." : "Your teacher has locked this Mac."
        steps = []
        button = ""
        showsSwitch = false
        ending = "It unlocks by itself when your teacher is ready. Your work is still open."
    }

    init(step: SetupStep, organization: String, needsAdministrator: Bool, alwaysReporting: Bool) {
        let askStaff = "If the Mac asks for an administrator, get help from your school's tech staff."
        let useSettings = ["Click Open System Settings below.", "Find ClassGuard in the list.", "Turn on the switch next to it."]
        // Students are told plainly which of the two their school chose.
        let whyLocation = "\(organization) needs Location turned on for ClassGuard, "
            + (alwaysReporting ? "so the school can see where this Mac is and find it if it is lost. "
                               : "so the school can find this Mac if it is marked lost. ")
            + "You can use this Mac as soon as it is on."

        switch step {
        case .screenRecording:
            why = "\(organization) needs Screen Recording turned on for ClassGuard, so teachers can see "
                + "this screen during class. You can use this Mac as soon as it is on."
            // Without the profile, macOS wants an administrator to approve this.
            steps = useSettings + [needsAdministrator ? askStaff : "If the Mac asks, choose Quit & Reopen."]
            button = "Open System Settings"
        case .askLocation:
            why = whyLocation
            steps = ["Click Turn On Location below.", "When the Mac asks about your location, click Allow.",
                     "If nothing happens, click Turn On Location again. In System Settings, turn on the switch next to ClassGuard."]
            button = "Turn On Location"
            showsSwitch = false
        case .turnOnLocation:
            why = whyLocation
            steps = useSettings + [askStaff]
            button = "Open System Settings"
        }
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
