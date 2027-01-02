import Foundation

/// A lockdown test on this Mac, and which apps close during it. It ends by
/// itself, also when this Mac loses its connection.
public struct LockdownTest: Equatable {
    /// How long a student has to save before other apps are asked to quit.
    public static let warning: TimeInterval = 10
    /// How long an app has to quit before it is hidden instead.
    public static let grace: TimeInterval = 15

    public static let chrome = "com.google.chrome"
    /// Always open, so its windows are hidden instead.
    public static let finder = "com.apple.finder"

    public let id: String
    public let started: Date
    public var until: Date
    public var allowed: Set<String>

    public init(_ test: LiveAnswer.Test, now: Date = Date()) {
        id = test.id
        started = now
        until = now.addingTimeInterval(test.seconds)
        allowed = Set(test.allowedApps.map { $0.lowercased() })
    }

    /// The same test goes on, with what the server says about it now.
    public mutating func update(_ test: LiveAnswer.Test, now: Date = Date()) {
        until = now.addingTimeInterval(test.seconds)
        allowed = Set(test.allowedApps.map { $0.lowercased() })
    }

    public func isOn(now: Date = Date()) -> Bool { now < until }
    public func hasWarned(now: Date = Date()) -> Bool { now >= started.addingTimeInterval(Self.warning) }

    /// - Parameters:
    ///   - signedAs: the ID that the app was signed with, if that is known. Another
    ///     app that only says it is Chrome has a different one.
    ///   - path: where the app is. What macOS itself needs stays.
    public func closes(_ bundleID: String?, signedAs: String?, path: String?) -> Bool {
        // A student could only open an app without an ID on purpose.
        guard let id = bundleID?.lowercased() else { return !Self.isPartOfSystem(path) }
        if id == Self.chrome { return signedAs.map { $0.lowercased() != Self.chrome } ?? false }
        return BlockList.canBlock(id) && !allowed.contains(id) && !Self.isPartOfSystem(path)
    }

    /// Tools without a place in the Dock can also put a window over a test.
    public func hides(toolNamed bundleID: String?, path: String?) -> Bool {
        guard let id = bundleID?.lowercased() else { return false }
        return !id.hasPrefix("com.apple.") && id != Self.chrome && BlockList.canBlock(id)
            && !allowed.contains(id) && !Self.isPartOfSystem(path)
    }

    static func isPartOfSystem(_ path: String?) -> Bool {
        guard let path else { return false }
        return path.hasPrefix("/System/Library/") && !path.hasPrefix("/System/Library/CoreServices/Applications/")
    }
}
