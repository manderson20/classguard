import CoreGraphics
import Foundation

enum Permission {
    static let checkArgument = "--check-permission"

    /// Runs in a short-lived copy of this app. CGPreflightScreenCaptureAccess
    /// can keep returning its first answer for the life of a process, so
    /// asking from the long-running app may miss the switch being turned on.
    static func runCheckAndExit() -> Never {
        print(CGPreflightScreenCaptureAccess() ? "granted" : "missing")
        exit(0)
    }

    /// nil means the check itself failed. Callers keep the last known answer,
    /// so a failed check never makes the pop-up appear.
    static func check() async -> Bool? {
        await withCheckedContinuation { continuation in
            DispatchQueue.global(qos: .utility).async {
                continuation.resume(returning: checkBlocking())
            }
        }
    }

    private static func checkBlocking() -> Bool? {
        guard let executable = Bundle.main.executableURL else { return nil }
        let process = Process()
        let output = Pipe()
        process.executableURL = executable
        process.arguments = [checkArgument]
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        do { try process.run() } catch { return nil }

        let timeout = DispatchWorkItem { if process.isRunning { process.terminate() } }
        DispatchQueue.global().asyncAfter(deadline: .now() + 5, execute: timeout)
        let data = output.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        timeout.cancel()

        switch String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines) {
        case "granted": return true
        case "missing": return false
        default: return nil
        }
    }
}
