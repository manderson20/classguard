import Foundation

/// Settings from the Mosyle profile. A managed value always wins over one a
/// student writes with `defaults`.
enum Config {
    private static let domain = "org.classguard.mac" as CFString

    private static func value(_ key: String) -> Any? {
        CFPreferencesAppSynchronize(domain)
        return CFPreferencesCopyAppValue(key as CFString, domain)
    }

    /// Off unless a profile turns it on. The same profile lets a standard
    /// user approve Screen Recording, so a Mac without it never shows a
    /// pop-up its student has no way to clear.
    static var gateEnabled: Bool { value("GateEnabled") as? Bool ?? false }

    static var unlockCodeHash: String? { value("UnlockCodeHash") as? String }

    static var organizationName: String { value("OrganizationName") as? String ?? "Your school" }
}
