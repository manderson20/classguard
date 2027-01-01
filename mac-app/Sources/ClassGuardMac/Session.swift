import CoreGraphics

/// The person in front of this Mac.
enum Session {
    private static var current: [String: Any]? { CGSessionCopyCurrentDictionary() as? [String: Any] }

    static var isLocked: Bool { current?["CGSSessionScreenIsLocked"] as? Bool == true }

    /// Signed in on the screen, and not switched to another user.
    static var isOnScreen: Bool { current?[kCGSessionOnConsoleKey as String] as? Bool == true }

    /// Seconds since the keyboard, mouse or trackpad was used.
    static var idle: Double? {
        // kCGAnyInputEventType, which Swift has no name for.
        CGEventType(rawValue: ~0).map { CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: $0) }
    }
}
