import CryptoKit
import Foundation

/// The staff code. It ends a teacher's lock, or pauses the setup screen, and works
/// offline. Only its hash is stored
/// on the Mac, because students can read managed preferences. The server makes
/// the same hash (backend/src/services/macApp.js). A
/// short code can still be guessed from its hash, so use 10+ characters.
public enum UnlockCode {
    public static let minimumLength = 10

    public static func hash(_ code: String) -> String {
        SHA256.hash(data: Data(("classguard-unlock:" + code).utf8))
            .map { String(format: "%02x", $0) }.joined()
    }

    public static func matches(_ code: String, storedHash: String?) -> Bool {
        guard let storedHash, !storedHash.isEmpty, code.count >= minimumLength else { return false }
        return hash(code) == storedHash.lowercased()
    }
}

/// Makes someone who keeps guessing wait.
public struct CodeTries {
    public static let allowed = 5
    public static let wait: TimeInterval = 60
    private var wrong = 0
    private var blockedUntil: Date?

    public init() {}

    public func mustWait(now: Date = Date()) -> Bool { blockedUntil.map { $0 > now } ?? false }

    public mutating func add(correct: Bool, now: Date = Date()) {
        wrong = correct ? 0 : wrong + 1
        guard wrong >= Self.allowed else { return }
        wrong = 0
        blockedUntil = now.addingTimeInterval(Self.wait)
    }
}
