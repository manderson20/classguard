import ClassGuardCore
import Foundation

struct MacUpdateSystem: UpdateSystem {
    let server: URL
    let team: String

    private static let app = URL(fileURLWithPath: "/Applications/ClassGuard.app")
    private static let updater = UpdateStatus.folder.appendingPathComponent("ClassGuardUpdater")
    private static let agent = "org.classguard.mac.agent"
    /// Everything the package installs.
    private static let installed = [
        app, updater,
        URL(fileURLWithPath: "/Library/LaunchAgents/\(agent).plist"),
        URL(fileURLWithPath: "/Library/LaunchDaemons/org.classguard.mac.updater.plist"),
    ]

    // Only root can write here, so nothing can swap the package after it is
    // checked.
    private let work = UpdateStatus.folder.appendingPathComponent("work", isDirectory: true)
    private let backup = UpdateStatus.folder.appendingPathComponent("backup", isDirectory: true)
    private var backupIsComplete: URL { backup.appendingPathComponent("complete") }

    private let files = FileManager.default
    private let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 60
        return URLSession(configuration: configuration)
    }()

    // MARK: Versions

    var installedVersion: AppVersion? {
        let info = NSDictionary(contentsOf: Self.app.appendingPathComponent("Contents/Info.plist"))
        return (info?["CFBundleShortVersionString"] as? String).flatMap { AppVersion($0) }
    }

    private struct Offer: Decodable { var version: String? }

    func offeredVersion() async throws -> AppVersion? {
        try JSONDecoder().decode(Offer.self, from: await get("api/v1/mac-app/update")).version.flatMap { AppVersion($0) }
    }

    private func get(_ path: String) async throws -> Data {
        let (data, response) = try await session.data(from: server.appendingPathComponent(path))
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return data
    }

    // MARK: Package

    func downloadPackage(_ version: AppVersion) async throws -> URL {
        let data = try await get("api/v1/mac-app/ClassGuard.pkg")
        try? files.removeItem(at: work)
        try files.createDirectory(at: work, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let package = work.appendingPathComponent("ClassGuard.pkg")
        try data.write(to: package)

        let signature = Command.run("/usr/sbin/pkgutil", ["--check-signature", package.path])
        guard PackageCheck.isSigned(byTeam: team, pkgutilOutput: signature.output, exitCode: signature.exitCode) else {
            throw UpdateFailure("The server's package was refused, because its signature could not be confirmed.")
        }
        let contents = work.appendingPathComponent("contents")
        guard Command.run("/usr/sbin/pkgutil", ["--expand", package.path, contents.path]).exitCode == 0,
              let info = try? Data(contentsOf: contents.appendingPathComponent("component.pkg/PackageInfo")),
              PackageCheck.version(fromPackageInfo: info) == version else {
            throw UpdateFailure("The server's package was refused, because it is not version \(version).")
        }
        return package
    }

    func install(_ package: URL) throws {
        defer { try? files.removeItem(at: work) }
        let result = Command.run("/usr/sbin/installer", ["-pkg", package.path, "-target", "/"], timeout: 600)
        guard result.exitCode == 0 else { throw UpdateFailure(result.output) }
    }

    func isHealthy(_ version: AppVersion?) -> Bool {
        guard CodeSignature.isValid(Self.app, identifier: "org.classguard.mac", team: team),
              CodeSignature.isValid(Self.updater, identifier: "org.classguard.mac.updater", team: team) else { return false }
        let app = Command.run(Self.app.appendingPathComponent("Contents/MacOS/ClassGuardMac").path, [UpdateStatus.versionArgument])
        guard app.exitCode == 0,
              let running = AppVersion(app.output.trimmingCharacters(in: .whitespacesAndNewlines)),
              version == nil || running == version else { return false }
        return Command.run(Self.updater.path, [UpdateStatus.versionArgument]).exitCode == 0
    }

    // MARK: Backup

    var hasBackup: Bool { files.fileExists(atPath: backup.path) }

    func backUp() throws {
        try? files.removeItem(at: backup)
        try files.createDirectory(at: backup, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        for original in Self.installed where files.fileExists(atPath: original.path) {
            try copy(original, to: backup.appendingPathComponent(original.lastPathComponent))
        }
        try Data().write(to: backupIsComplete)
    }

    func restoreBackup() throws {
        // Stopped while backing up, so nothing had been replaced yet.
        guard files.fileExists(atPath: backupIsComplete.path) else { return }
        for original in Self.installed {
            let saved = backup.appendingPathComponent(original.lastPathComponent)
            guard files.fileExists(atPath: saved.path) else { continue }
            if files.fileExists(atPath: original.path) { try files.removeItem(at: original) }
            try copy(saved, to: original)
        }
        restartApp()
    }

    func discardBackup() { try? files.removeItem(at: backup) }

    // ditto keeps owners, permissions and signatures.
    private func copy(_ source: URL, to destination: URL) throws {
        let result = Command.run("/usr/bin/ditto", [source.path, destination.path])
        guard result.exitCode == 0 else { throw UpdateFailure(result.output) }
    }

    private func restartApp() {
        guard let owner = try? files.attributesOfItem(atPath: "/dev/console")[.ownerAccountID] as? NSNumber,
              owner.intValue >= 500 else { return }
        _ = Command.run("/bin/launchctl", ["kickstart", "-k", "gui/\(owner)/\(Self.agent)"])
    }
}
