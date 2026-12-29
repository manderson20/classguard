import Foundation

/// Settings from the MDM profile, or from the file the install script writes.
/// Both belong to the administrator. A value a student sets with `defaults`
/// is never read.
public enum Config {
    private static let domain = "org.classguard.mac" as CFString

    private static func value(_ key: String) -> Any? {
        CFPreferencesAppSynchronize(domain)
        if CFPreferencesAppValueIsForced(key as CFString, domain) {
            return CFPreferencesCopyAppValue(key as CFString, domain)
        }
        // /Library/Preferences/org.classguard.mac.plist
        return CFPreferencesCopyValue(key as CFString, domain, kCFPreferencesAnyUser, kCFPreferencesCurrentHost)
    }

    public static var serverURL: URL? {
        guard let text = value("ServerURL") as? String, let url = URL(string: text) else { return nil }
        // Without encryption only to this Mac itself, which test-app.sh does.
        return url.scheme == "https" || (url.scheme == "http" && url.host == "localhost") ? url : nil
    }

    public static var enrollmentKey: String? { value("EnrollmentKey") as? String }

    /// Made by the installer and different on every Mac. The server keeps the
    /// first one it sees, so another Mac can't report as this one.
    public static var deviceKey: String? {
        guard let text = try? String(contentsOfFile: "/Library/ClassGuard/device-key", encoding: .utf8) else { return nil }
        return validDeviceKey(text)
    }

    static func validDeviceKey(_ text: String) -> String? {
        let key = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return key.range(of: "^[0-9a-f]{64}$", options: .regularExpression) == nil ? nil : key
    }

    /// The same profile lets a standard user approve Screen Recording.
    public static var hasProfile: Bool { CFPreferencesAppValueIsForced("GateEnabled" as CFString, domain) }

    /// Whether this Mac should load the filter for site names.
    public static var usesSiteFilter: Bool { value("SiteFilter") as? Bool ?? false }

    /// Used until the server answers. Off when nothing says otherwise.
    public static var profileSettings: GateSettings {
        GateSettings(gateEnabled: value("GateEnabled") as? Bool ?? false,
                     organizationName: value("OrganizationName") as? String ?? "Your school",
                     unlockCodeHash: value("UnlockCodeHash") as? String,
                     gateLocation: value("GateLocation") as? Bool ?? false,
                     gateAdministrators: value("GateAdministrators") as? Bool ?? false)
    }
}
