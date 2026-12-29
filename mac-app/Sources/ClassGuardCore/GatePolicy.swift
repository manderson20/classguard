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

/// What the student still has to turn on, in this order.
public enum SetupStep: Equatable {
    case screenRecording
    /// macOS hasn't asked about location yet, so its own question can answer it.
    case askLocation
    /// It was refused, and only System Settings can change that.
    case turnOnLocation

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
        if settings.gateEnabled, screenRecording == false { return .screenRecording }
        guard settings.gateLocation else { return nil }
        switch location {
        case .notAsked: return .askLocation
        case .denied: return .turnOnLocation
        case .granted, .servicesOff, nil: return nil
        }
    }
}

public struct GateInputs {
    public var step: SetupStep?
    /// A teacher locked this Mac.
    public var locked: Bool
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
        if let until = i.pausedUntil, until > i.now { return .hidden }
        guard i.settingsOpened, !i.locked else { return .covering }
        // No frontmost app happens briefly while Settings is launching.
        guard let front = i.frontmostBundleID else { return .behindSettings }
        return allowedDuringSetup.contains(front) ? .behindSettings : .covering
    }
}
