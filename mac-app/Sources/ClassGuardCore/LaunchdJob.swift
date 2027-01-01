import Foundation

public enum LaunchdJob {
    /// The process, from what `launchctl print` says about a job.
    public static func pid(in output: String) -> Int32? {
        for line in output.split(separator: "\n") {
            let parts = line.split(separator: "=").map { $0.trimmingCharacters(in: .whitespaces) }
            if parts.count == 2, parts[0] == "pid" { return Int32(parts[1]) }
        }
        return nil
    }
}
