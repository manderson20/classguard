import ClassGuardCore
import Foundation

/// Sends the server every override code that was typed here. What can't be sent
/// now waits in a file, also through a restart.
@MainActor
final class OverrideReporter {
    private var waiting: [OverrideReport]
    private var sending = false

    private static let file = FileManager.default
        .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("ClassGuard/overrides.json")

    init() {
        waiting = (try? Data(contentsOf: Self.file)).flatMap { try? JSONDecoder().decode([OverrideReport].self, from: $0) } ?? []
    }

    func add(_ report: OverrideReport) {
        // Enough for weeks without a connection, and not without end.
        waiting = waiting.suffix(499) + [report]
        save()
        send()
    }

    func send() {
        guard !sending, !waiting.isEmpty else { return }
        sending = true
        Task { @MainActor in
            defer { sending = false }
            while let next = waiting.first {
                do {
                    _ = try await Server.post("override", next, timeout: 15)
                } catch let error as NSError where error.domain == "ClassGuard" && error.code == 400 {
                    // The server can't read this one, so it must not hold up the rest.
                } catch {
                    return // Tried again after the next check-in.
                }
                waiting.removeAll { $0.id == next.id }
                save()
            }
        }
    }

    private func save() {
        try? FileManager.default.createDirectory(at: Self.file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? JSONEncoder().encode(waiting).write(to: Self.file, options: .atomic)
    }
}
