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
        guard let text = value("ServerURL") as? String, let url = URL(string: text), url.scheme == "https" else { return nil }
        return url
    }

    public static var enrollmentKey: String? { value("EnrollmentKey") as? String }

    /// The same profile lets a standard user approve Screen Recording.
    public static var hasProfile: Bool { CFPreferencesAppValueIsForced("GateEnabled" as CFString, domain) }

    /// Used until the server answers. Off when nothing says otherwise.
    public static var profileSettings: GateSettings {
        GateSettings(gateEnabled: value("GateEnabled") as? Bool ?? false,
                     organizationName: value("OrganizationName") as? String ?? "Your school",
                     unlockCodeHash: value("UnlockCodeHash") as? String)
    }
}
