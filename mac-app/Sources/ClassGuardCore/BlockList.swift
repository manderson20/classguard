import Foundation

/// Who signed an app and what they called it. Renaming or moving the app
/// changes neither.
public struct AppIdentity: Hashable {
    public let signingID: String
    /// nil for Apple's own apps and for unsigned or ad hoc signed apps.
    public let teamID: String?

    public init(signingID: String, teamID: String?) {
        self.signingID = signingID
        self.teamID = teamID
    }
}

/// Temporary app blocks. Each one ends by itself.
public struct BlockList {
    /// Quitting these would break the Mac, the pop-up or a student's
    /// accessibility tools.
    public static let neverBlock: Set<String> = [
        GatePolicy.appBundleID,
        "com.apple.finder", "com.apple.dock", "com.apple.loginwindow",
        "com.apple.systemuiserver", "com.apple.controlcenter",
        "com.apple.notificationcenterui", "com.apple.systempreferences",
        "com.apple.VoiceOver", "com.apple.KeyboardViewer",
        "com.apple.inputmethod.AssistiveControl",
        "org.safeexambrowser.SafeExamBrowser",
    ]

    private var expiry: [AppIdentity: Date] = [:]

    public init() {}

    public static func canBlock(_ app: AppIdentity) -> Bool { !neverBlock.contains(app.signingID) }

    @discardableResult
    public mutating func block(_ app: AppIdentity, until: Date) -> Bool {
        guard Self.canBlock(app) else { return false }
        expiry[app] = until
        return true
    }

    public mutating func unblockAll() { expiry.removeAll() }

    public func isBlocked(_ app: AppIdentity, now: Date = Date()) -> Bool {
        guard let until = expiry[app] else { return false }
        return until > now
    }

    public func hasActiveBlocks(now: Date = Date()) -> Bool { expiry.values.contains { $0 > now } }
}
