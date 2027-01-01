import ClassGuardCore
import Foundation

/// The app, which launchd runs for whoever is signed in on the screen.
enum Agent {
    static let label = "org.classguard.mac.agent"
    private static let plist = "/Library/LaunchAgents/\(label).plist"

    private static var user: Int? {
        let owner = try? FileManager.default.attributesOfItem(atPath: "/dev/console")[.ownerAccountID] as? NSNumber
        return owner.flatMap { $0.intValue >= 500 ? $0.intValue : nil }
    }

    private static func launchctl(_ arguments: String...) -> (exitCode: Int32, output: String) {
        Command.run("/bin/launchctl", arguments)
    }

    /// launchd restarts the app after a crash or a force-quit. But people can tell
    /// launchd to unload it, and can pause their own programs, without being an
    /// administrator. This undoes both.
    static func keepRunning() {
        guard let user, FileManager.default.fileExists(atPath: plist) else { return }
        let service = "gui/\(user)/\(label)"
        let job = launchctl("print", service)
        guard job.exitCode == 0 else {
            _ = launchctl("enable", service)
            // Also fails while that person is still signing in.
            if launchctl("bootstrap", "gui/\(user)", plist).exitCode == 0 { print("The app was unloaded, and is loaded again.") }
            return
        }
        if let pid = LaunchdJob.pid(in: job.output),
           Command.run("/bin/ps", ["-o", "state=", "-p", "\(pid)"]).output.hasPrefix("T") {
            kill(pid, SIGCONT)
            print("The app was paused, and runs again.")
        }
    }

    static func restart() {
        guard let user else { return }
        _ = launchctl("kickstart", "-k", "gui/\(user)/\(label)")
    }
}
