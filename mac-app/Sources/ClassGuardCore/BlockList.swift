import Foundation

/// The apps a teacher has blocked. Each block ends by itself, also when this
/// Mac loses its connection.
public struct BlockList {
    /// Quitting these would break the Mac, the pop-up or a student's
    /// accessibility tools. The server has the same list (macControl.js).
    public static let neverBlock = Set([
        GatePolicy.appBundleID,
        "com.apple.finder", "com.apple.dock", "com.apple.loginwindow",
        "com.apple.systemuiserver", "com.apple.controlcenter",
        "com.apple.notificationcenterui", "com.apple.systempreferences",
        "com.apple.VoiceOver", "com.apple.KeyboardViewer",
        "com.apple.inputmethod.AssistiveControl",
        "org.safeexambrowser.SafeExamBrowser",
    ].map { $0.lowercased() })

    private var expiry: [String: Date] = [:]

    public init() {}

    public static func canBlock(_ id: String) -> Bool { !neverBlock.contains(id.lowercased()) }

    /// The server always sends the whole list.
    public mutating func replace(with apps: [LiveAnswer.BlockedApp], now: Date = Date()) {
        expiry = [:]
        for app in apps where Self.canBlock(app.id) {
            expiry[app.id.lowercased()] = now.addingTimeInterval(app.seconds)
        }
    }

    /// - Parameter ids: the app's bundle ID, and the ID it was signed with,
    ///   which a student can't change without breaking the signature.
    public func isBlocked(_ ids: [String?], now: Date = Date()) -> Bool {
        let ids = ids.compactMap { $0?.lowercased() }
        guard ids.allSatisfy(Self.canBlock) else { return false }
        return ids.contains { (expiry[$0] ?? .distantPast) > now }
    }

    public func isEmpty(now: Date = Date()) -> Bool { !expiry.values.contains { $0 > now } }
}
