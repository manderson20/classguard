import Foundation

/// How the last update went. The updater writes it as root, and the app reads
/// it to tell the server.
public struct UpdateStatus: Codable, Equatable {
    public static let versionArgument = "--version"
    public static let folder = URL(fileURLWithPath: "/Library/ClassGuard", isDirectory: true)
    static let file = folder.appendingPathComponent("update-status.json")

    public var failedVersion: String?
    public var failedAt: Date?
    public var error: String?

    public init(failedVersion: String? = nil, failedAt: Date? = nil, error: String? = nil) {
        self.failedVersion = failedVersion
        self.failedAt = failedAt
        self.error = error
    }

    public static func load() -> UpdateStatus? {
        guard let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(UpdateStatus.self, from: data)
    }

    public func save() throws {
        try JSONEncoder().encode(self).write(to: Self.file, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: Self.file.path)
    }
}

public struct UpdateFailure: Error, Equatable {
    public let message: String
    public init(_ message: String) { self.message = message }
}

/// The parts of an update that touch the Mac, so the order of steps can be
/// tested without them.
public protocol UpdateSystem {
    var installedVersion: AppVersion? { get }
    var hasBackup: Bool { get }
    /// nil when the server has updates switched off.
    func offeredVersion() async throws -> AppVersion?
    /// Returns a package only once its signature and version are checked.
    /// Throws UpdateFailure if they are wrong, anything else if it can't be
    /// downloaded.
    func downloadPackage(_ version: AppVersion) async throws -> URL
    func backUp() throws
    func install(_ package: URL) throws
    /// Whether the installed copy is genuine and starts. nil accepts any version.
    func isHealthy(_ version: AppVersion?) -> Bool
    func restoreBackup() throws
    func discardBackup()
}

public enum Updater {
    /// How long to leave a version alone after it failed. A version that
    /// can't work here would otherwise restart the app every hour.
    static let retryDelay: TimeInterval = 24 * 3600

    public static func run(_ system: UpdateSystem, previous: UpdateStatus?, now: Date) async -> UpdateStatus {
        let unchanged = previous ?? UpdateStatus()

        // A backup is only left behind when the Mac was switched off mid-update.
        if system.hasBackup {
            if !system.isHealthy(nil) {
                do { try system.restoreBackup() } catch {
                    return UpdateStatus(error: "An update was interrupted, and the earlier version could not be put back.")
                }
            }
            system.discardBackup()
        }

        // Offline is normal for a laptop, so it isn't reported.
        guard let offered = try? await system.offeredVersion() else { return unchanged }
        // Never goes back to an older version.
        if let installed = system.installedVersion, installed >= offered { return UpdateStatus() }
        if let previous, previous.failedVersion == offered.description, let failedAt = previous.failedAt,
           now >= failedAt, now.timeIntervalSince(failedAt) < retryDelay { return previous }

        func failed(_ message: String) -> UpdateStatus {
            UpdateStatus(failedVersion: offered.description, failedAt: now, error: message)
        }

        let package: URL
        do {
            package = try await system.downloadPackage(offered)
        } catch let failure as UpdateFailure {
            return failed(failure.message)
        } catch {
            return unchanged
        }

        do { try system.backUp() } catch {
            system.discardBackup()
            return failed("The update was not started, because the current version could not be backed up.")
        }

        var reason = "Version \(offered) did not start after it was installed."
        do { try system.install(package) } catch {
            reason = "Version \(offered) could not be installed."
        }
        if system.isHealthy(offered) {
            system.discardBackup()
            return UpdateStatus()
        }
        do { try system.restoreBackup() } catch {
            // Keep the backup, so the next run tries again.
            return failed(reason + " The earlier version could not be put back.")
        }
        system.discardBackup()
        return failed(reason + " The earlier version is back in place.")
    }
}
