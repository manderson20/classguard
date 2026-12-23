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

public struct GateInputs {
    public var enabled: Bool
    public var permissionGranted: Bool
    public var pausedUntil: Date?
    public var examRunning: Bool
    /// The student pressed "Open System Settings".
    public var settingsOpened: Bool
    public var frontmostBundleID: String?
    public var now: Date

    public init(enabled: Bool, permissionGranted: Bool, pausedUntil: Date? = nil,
                examRunning: Bool = false, settingsOpened: Bool = false,
                frontmostBundleID: String? = nil, now: Date = Date()) {
        self.enabled = enabled
        self.permissionGranted = permissionGranted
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
        "com.apple.UserNotificationCenter",
        "com.apple.accessibility.universalAccessAuthWarn",
        "com.apple.LocalAuthentication.UIAgent",
        "com.apple.VoiceOver",
        "com.apple.loginwindow",
    ]

    public static func state(for i: GateInputs) -> GateState {
        guard i.enabled, !i.permissionGranted, !i.examRunning else { return .hidden }
        if let until = i.pausedUntil, until > i.now { return .hidden }
        guard i.settingsOpened else { return .covering }
        // No frontmost app happens briefly while Settings is launching.
        guard let front = i.frontmostBundleID else { return .behindSettings }
        return allowedDuringSetup.contains(front) ? .behindSettings : .covering
    }
}
