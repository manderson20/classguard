import AppKit
import ClassGuardCore
import IOKit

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

    private let startedAt = Date()
    private var timer: Timer?
    private var busy = false
    private var again = false

    private let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        // Longer than the server keeps a live request open.
        configuration.timeoutIntervalForRequest = 40
        return URLSession(configuration: configuration)
    }()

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
        guard Config.serverURL != nil, Config.enrollmentKey != nil, let serial = Self.serialNumber else {
            status = .notSetUp
            return
        }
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

    private func send(serial: String) async throws -> ServerSettings {
        let version = ProcessInfo.processInfo.operatingSystemVersion
        let data = try await post("check-in", CheckIn(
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
            appUse: appUse?.nextBatch()), timeout: 15)
        return try JSONDecoder().decode(ServerSettings.self, from: data)
    }

    /// Sends one request to the server as this Mac.
    func post<Body: Encodable>(_ path: String, _ body: Body, timeout: TimeInterval) async throws -> Data {
        guard let server = Config.serverURL, let key = Config.enrollmentKey else { throw URLError(.badURL) }
        var request = URLRequest(url: server.appendingPathComponent("api/v1/mac-app/\(path)"), timeoutInterval: timeout)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(key, forHTTPHeaderField: "X-ClassGuard-Key")
        request.setValue(Config.deviceKey, forHTTPHeaderField: "X-ClassGuard-Device-Key")
        request.httpBody = try JSONEncoder().encode(body)

        let (data, response) = try await session.data(for: request)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard code == 200 else {
            throw NSError(domain: "ClassGuard", code: code, userInfo: [
                NSLocalizedDescriptionKey: code == 401 ? "The server did not accept this Mac's key" : "The server answered with error \(code)",
            ])
        }
        return data
    }

    private static var uptimeSeconds: Int? {
        var boot = timeval()
        var size = MemoryLayout<timeval>.size
        guard sysctlbyname("kern.boottime", &boot, &size, nil, 0) == 0, boot.tv_sec > 0 else { return nil }
        return max(0, Int(Date().timeIntervalSince1970) - boot.tv_sec)
    }

    static let serialNumber: String? = {
        let service = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("IOPlatformExpertDevice"))
        guard service != 0 else { return nil }
        defer { IOObjectRelease(service) }
        return IORegistryEntryCreateCFProperty(service, kIOPlatformSerialNumberKey as CFString, kCFAllocatorDefault, 0)?
            .takeRetainedValue() as? String
    }()
}
