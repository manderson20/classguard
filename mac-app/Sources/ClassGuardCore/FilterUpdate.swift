import Foundation

/// When a new version of the site filter may replace the one that is running.
///
/// Connections can drop for a moment then, so it waits until school is out and
/// nobody is using this Mac. The old filter goes on working until that time.
public enum FilterUpdate: String {
    /// An administrator of ClassGuard pressed Update now.
    case now
    case quiet
    /// During school hours, and until the server has answered.
    case later

    /// - Parameters:
    ///   - uptime: seconds since this Mac started.
    ///   - idle: seconds since the keyboard, mouse or trackpad was used.
    ///   - waited: seconds since the new version was first held back.
    public func mayReplace(uptime: TimeInterval, idle: TimeInterval, isLocked: Bool, waited: TimeInterval) -> Bool {
        switch self {
        case .now: true
        case .quiet: uptime < 600 || idle >= 300 || isLocked || waited >= 86_400
        case .later: false
        }
    }
}
