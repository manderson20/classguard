import CryptoKit
import Foundation

/// The offline code IT can type to pause the pop-up. Only its hash is stored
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
