import AppKit
import ClassGuardCore

/// Checks in with the ClassGuard server once a minute: reports this Mac's
/// status and picks up its settings.
@MainActor
final class ServerClient {
    enum Status: Equatable { case notSetUp, connecting, connected, failed(String) }

    private(set) var status: Status = .connecting
    private(set) var settings: ServerSettings?
    var onSettings: (() -> Void)?
    var screenRecording: () -> Bool? = { nil }
    var location: LocationReporter?
    var appUse: AppUseRecorder?
    var siteFilter: SiteFilterInstaller?

    private let startedAt = Date()
    private var timer: Timer?
    private var busy = false
    private var again = false

    /// The first few seconds, before the server has answered or failed to.
    private var waiting: Bool {
        status == .connecting && Config.serverURL != nil && Date().timeIntervalSince(startedAt) < 20
    }

    var effectiveSettings: GateSettings {
        GateSettings.resolve(server: settings, profile: Config.profileSettings, waiting: waiting)
    }

    func start() {
        timer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.checkIn() }
        }
        checkIn()
    }

    func checkIn() {
        // A change that arrives mid-request still has to be reported.
        guard !busy else { again = true; return }
        guard Config.serverURL != nil, Config.enrollmentKey != nil, let serial = Server.serialNumber else {
            status = .notSetUp
            return
        }
        siteFilter?.startIfNeeded()
        busy = true
        Task { @MainActor in
            let startedAt = Date()
            do {
                let answer = try await send(serial: serial)
                settings = answer
                status = .connected
                location?.sent(reportedAt: startedAt)
                appUse?.apply(answer)
            } catch {
                // Keep the last settings: losing Wi-Fi must not change anything.
                status = .failed(error.localizedDescription)
            }
            busy = false
            onSettings?()
            if again { again = false; checkIn() }
        }
    }

    /// Without a connection, only this Mac is unlocked.
    func reportOverride(code: String) {
        guard let serial = Server.serialNumber else { return }
        Task { @MainActor in
            _ = try? await Server.post("override", OverrideReport(serialNumber: serial, code: code), timeout: 15)
        }
    }

    private func send(serial: String) async throws -> ServerSettings {
        let version = ProcessInfo.processInfo.operatingSystemVersion
        let data = try await Server.post("check-in", CheckIn(
            serialNumber: serial,
            computerName: Host.current().localizedName,
            consoleUser: NSUserName(),
            osVersion: "\(version.majorVersion).\(version.minorVersion).\(version.patchVersion)",
            appVersion: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
            screenRecording: screenRecording(),
            hasProfile: Config.hasProfile,
            updateError: UpdateStatus.load()?.error,
            locationStatus: location?.status,
            location: location?.report,
            uptimeSeconds: Self.uptimeSeconds,
            appUse: appUse?.nextBatch(),
            siteFilterError: siteFilter?.problem), timeout: 15)
        return try JSONDecoder().decode(ServerSettings.self, from: data)
    }

    private static var uptimeSeconds: Int? {
        var boot = timeval()
        var size = MemoryLayout<timeval>.size
        guard sysctlbyname("kern.boottime", &boot, &size, nil, 0) == 0, boot.tv_sec > 0 else { return nil }
        return max(0, Int(Date().timeIntervalSince1970) - boot.tv_sec)
    }
}
