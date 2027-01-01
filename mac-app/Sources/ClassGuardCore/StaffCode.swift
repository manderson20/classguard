import CommonCrypto
import CryptoKit
import Foundation

/// The override codes that work on this Mac, from the server. They are only
/// fingerprints. A student may find them, but they can't be turned back into codes
/// or used to report an override (see backend/src/services/staffCodes.js). Kept in
/// memory only, so after a restart this Mac needs its server once.
public struct StaffCodes: Codable, Equatable {
    public var salt: String
    public var rounds: Int
    /// Ends a teacher's lock.
    public var lock: [String]
    /// Pauses the setup screen.
    public var setup: [String]

    /// Proof of the code that was typed, or nil when it doesn't work here.
    public func match(_ code: String, for screen: OverrideReport.Screen, serialNumber: String) -> String? {
        let hash = StaffCode.hash(code, salt: salt, rounds: rounds)
        let works = screen == .lock ? lock : setup
        return works.contains(StaffCode.fingerprint(hash, serialNumber: serialNumber)) ? hash : nil
    }
}

/// The same steps as on the server.
public enum StaffCode {
    /// Capitals and dashes don't matter, nor do letters that look like numbers.
    static func normalize(_ code: String) -> String {
        code.lowercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }
            .replacingOccurrences(of: "o", with: "0")
            .replacingOccurrences(of: "i", with: "1")
            .replacingOccurrences(of: "l", with: "1")
    }

    /// Slow on purpose, so that codes can't be guessed from a fingerprint.
    static func hash(_ code: String, salt: String, rounds: Int) -> String {
        let code = normalize(code)
        let salt = Array(salt.utf8)
        var key = [UInt8](repeating: 0, count: 32)
        CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), code, code.utf8.count, salt, salt.count,
                             CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), UInt32(clamping: rounds), &key, key.count)
        return hex(key)
    }

    static func fingerprint(_ hash: String, serialNumber: String) -> String {
        hex(SHA256.hash(data: Data("\(hash):\(serialNumber.uppercased())".utf8)))
    }

    static func sign(_ text: String, with hash: String) -> String {
        hex(HMAC<SHA256>.authenticationCode(for: Data(text.utf8), using: SymmetricKey(data: Data(hash.utf8))))
    }

    private static func hex<Bytes: Sequence>(_ bytes: Bytes) -> String where Bytes.Element == UInt8 {
        bytes.map { String(format: "%02x", $0) }.joined()
    }
}

/// Tells the server that someone typed an override code here, right or wrong.
public struct OverrideReport: Codable, Equatable {
    public enum Screen: String, Codable { case lock, setup }

    public var serialNumber: String
    /// The same each time this is sent, so the server counts it once.
    public var id: String
    public var screen: Screen
    /// The lock that the code ended, so the server never ends a newer one.
    public var lockID: String?
    /// Seconds since 1970.
    public var usedAt: Int
    public var ok: Bool
    /// Shows whose code it was, without the code.
    public var proof: String?

    enum CodingKeys: String, CodingKey {
        case serialNumber = "serial_number"
        case lockID = "lock_id"
        case usedAt = "used_at"
        case id, screen, ok, proof
    }

    /// - Parameter hash: from `StaffCodes.match`. nil: the code didn't work.
    public init(serialNumber: String, screen: Screen, lockID: String? = nil, hash: String?, id: UUID = UUID(), now: Date = Date()) {
        self.serialNumber = serialNumber
        self.id = id.uuidString.lowercased()
        self.screen = screen
        self.lockID = lockID
        usedAt = Int(now.timeIntervalSince1970)
        ok = hash != nil
        proof = hash.map { StaffCode.sign("\(self.id)|\(serialNumber.uppercased())|\(screen.rawValue)|\(usedAt)", with: $0) }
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
