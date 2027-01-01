import Foundation

/// What the permission pop-up should be doing right now.
public enum GateState: Equatable {
    /// Nothing on screen.
    case hidden
    /// Covers everything, including other apps.
    case covering
    /// Still covers the desktop, but sits below System Settings and macOS
    /// permission dialogs so the student can turn the switch on.
    case behindSettings
}

/// Something on the checklist that isn't on yet, and how to turn it on.
public enum SetupStep: Equatable {
    case screenRecording
    /// macOS hasn't asked about location yet, so its own question can answer it.
    case askLocation
    /// It was refused, and only System Settings can change that.
    case turnOnLocation
    /// Only on a Mac where no MDM allowed the website filter.
    case allowFilter

    /// An unknown answer counts as granted: never lock a Mac on a failed
    /// check. The same goes for a Mac with Location Services off altogether,
    /// because a student may not be able to turn that on.
    ///
    /// - Parameter administrator: the signed-in user is an administrator of
    ///   this Mac. They are never covered unless the server says to, so an
    ///   admin can't be locked out of their own Mac. nil: not checked yet.
    public static func next(settings: GateSettings, administrator: Bool?, screenRecording: Bool?,
                            location: LocationStatus?) -> SetupStep? {
        guard let administrator, !administrator || settings.gateAdministrators else { return nil }
        return SetupItem.list(settings: settings, screenRecording: screenRecording, location: location, siteFilter: nil)
            .compactMap(\.missing).first
    }
}

/// One line of the checklist on the setup screen.
public struct SetupItem: Equatable {
    public enum Kind: Equatable { case screenRecording, location, siteFilter }
    public var kind: Kind
    /// nil once it is on.
    public var missing: SetupStep?
    public var isOn: Bool { missing == nil }

    public init(_ kind: Kind, missing: SetupStep?) {
        self.kind = kind
        self.missing = missing
    }

    /// What the school asks for on this Mac.
    /// - Parameter siteFilter: nil when it isn't used, or not known yet. A
    ///   student can't always allow it, so the Mac is never held up for it.
    public static func list(settings: GateSettings, screenRecording: Bool?, location: LocationStatus?,
                            siteFilter: Bool?) -> [SetupItem] {
        var items: [SetupItem] = []
        if settings.gateEnabled, let screenRecording {
            items.append(SetupItem(.screenRecording, missing: screenRecording ? nil : .screenRecording))
        }
        if settings.gateLocation {
            switch location {
            case .notAsked: items.append(SetupItem(.location, missing: .askLocation))
            case .denied: items.append(SetupItem(.location, missing: .turnOnLocation))
            case .granted: items.append(SetupItem(.location, missing: nil))
            case .servicesOff, nil: break
            }
        }
        if let siteFilter { items.append(SetupItem(.siteFilter, missing: siteFilter ? nil : .allowFilter)) }
        return items
    }
}

public struct GateInputs {
    public var step: SetupStep?
    /// A teacher locked this Mac.
    public var locked: Bool
    /// Staff paused setup with their code. A teacher's lock doesn't wait for that.
    public var pausedUntil: Date?
    public var examRunning: Bool
    /// The student pressed the pop-up's button.
    public var settingsOpened: Bool
    public var frontmostBundleID: String?
    public var now: Date

    public init(step: SetupStep?, locked: Bool = false, pausedUntil: Date? = nil,
                examRunning: Bool = false, settingsOpened: Bool = false,
                frontmostBundleID: String? = nil, now: Date = Date()) {
        self.step = step
        self.locked = locked
        self.pausedUntil = pausedUntil
        self.examRunning = examRunning
        self.settingsOpened = settingsOpened
        self.frontmostBundleID = frontmostBundleID
        self.now = now
    }
}

public enum GatePolicy {
    public static let appBundleID = "org.classguard.mac"

    /// Safe Exam Browser owns the screen during a test. Covering it would
    /// trap a student mid-exam.
    public static let examBundleIDs: Set<String> = ["org.safeexambrowser.SafeExamBrowser"]

    /// Apps the student may use while turning the switch on: System Settings
    /// plus the macOS processes that draw permission and password dialogs,
    /// and VoiceOver.
    public static let allowedDuringSetup: Set<String> = [
        appBundleID,
        "com.apple.systempreferences",
        "com.apple.SecurityAgent",
        "com.apple.CoreLocationAgent",
        "com.apple.UserNotificationCenter",
        "com.apple.accessibility.universalAccessAuthWarn",
        "com.apple.LocalAuthentication.UIAgent",
        "com.apple.VoiceOver",
        "com.apple.loginwindow",
    ]

    public static func state(for i: GateInputs) -> GateState {
        guard i.step != nil || i.locked, !i.examRunning else { return .hidden }
        if i.locked { return .covering }
        if let until = i.pausedUntil, until > i.now { return .hidden }
        guard i.settingsOpened else { return .covering }
        // No frontmost app happens briefly while Settings is launching.
        guard let front = i.frontmostBundleID else { return .behindSettings }
        return allowedDuringSetup.contains(front) ? .behindSettings : .covering
    }
}
