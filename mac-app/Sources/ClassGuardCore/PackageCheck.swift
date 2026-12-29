import Foundation

/// Decides whether a downloaded package may be installed.
public enum PackageCheck {
    public static let identifier = "org.classguard.mac.pkg"

    /// Reads what `pkgutil --check-signature` printed. macOS checks the
    /// signature and the certificate chain; this makes sure that it was happy
    /// with both, and that the signer is the developer who signed the updater.
    ///
    /// Any other status is refused, which includes "expired". A release has to
    /// be signed again once its certificate runs out.
    public static func isSigned(byTeam team: String, pkgutilOutput: String, exitCode: Int32) -> Bool {
        guard exitCode == 0, !team.isEmpty else { return false }
        let lines = pkgutilOutput.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }
        guard lines.first(where: { $0.hasPrefix("Status:") })
                == "Status: signed by a developer certificate issued by Apple for distribution",
              let signer = lines.first(where: { $0.hasPrefix("1. ") }) else { return false }
        return signer.hasPrefix("1. Developer ID Installer: ") && signer.hasSuffix(" (\(team))")
    }

    /// The version written inside the signed package, so that a server can't
    /// pass off an old release as a new one.
    public static func version(fromPackageInfo xml: Data) -> AppVersion? {
        guard let root = try? XMLDocument(data: xml).rootElement(), root.name == "pkg-info",
              root.attribute(forName: "identifier")?.stringValue == identifier,
              let version = root.attribute(forName: "version")?.stringValue else { return nil }
        return AppVersion(version)
    }
}
