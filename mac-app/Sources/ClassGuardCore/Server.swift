import Foundation
import IOKit

/// Requests to the ClassGuard server as this Mac.
public enum Server {
    private static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        // Longer than the server keeps a live request open.
        configuration.timeoutIntervalForRequest = 40
        return URLSession(configuration: configuration)
    }()

    public static func post<Body: Encodable>(_ path: String, _ body: Body, timeout: TimeInterval) async throws -> Data {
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

    /// The school's logo. Anyone may ask for it, so no key is sent.
    public static func branding() async throws -> Branding {
        guard let server = Config.serverURL else { throw URLError(.badURL) }
        let request = URLRequest(url: server.appendingPathComponent("api/v1/branding"), timeoutInterval: 15)
        let (data, response) = try await session.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return try JSONDecoder().decode(Branding.self, from: data)
    }

    public static let serialNumber: String? = {
        let service = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("IOPlatformExpertDevice"))
        guard service != 0 else { return nil }
        defer { IOObjectRelease(service) }
        return IORegistryEntryCreateCFProperty(service, kIOPlatformSerialNumberKey as CFString, kCFAllocatorDefault, 0)?
            .takeRetainedValue() as? String
    }()
}
