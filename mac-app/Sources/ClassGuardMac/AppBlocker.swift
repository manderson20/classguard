import AppKit
import ClassGuardCore
import Security

/// Quits blocked apps when they are running and whenever they open.
@MainActor
final class AppBlocker {
    private var list = BlockList()

    var hasActiveBlocks: Bool { list.hasActiveBlocks() }

    func start() {
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didLaunchApplicationNotification, object: nil, queue: .main) { [weak self] note in
            guard let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
            MainActor.assumeIsolated {
                guard let self, let identity = Self.identity(of: app), self.list.isBlocked(identity) else { return }
                app.forceTerminate()
            }
        }
    }

    /// Reads the signature of the running process, not the app's name.
    static func identity(of app: NSRunningApplication) -> AppIdentity? {
        var code: SecCode?
        let attributes = [kSecGuestAttributePid: app.processIdentifier] as CFDictionary
        guard SecCodeCopyGuestWithAttributes(nil, attributes, [], &code) == errSecSuccess, let code else { return nil }
        var staticCode: SecStaticCode?
        guard SecCodeCopyStaticCode(code, [], &staticCode) == errSecSuccess, let staticCode else { return nil }
        var info: CFDictionary?
        guard SecCodeCopySigningInformation(staticCode, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
              let values = info as? [String: Any],
              let signingID = values[kSecCodeInfoIdentifier as String] as? String else { return nil }
        return AppIdentity(signingID: signingID, teamID: values[kSecCodeInfoTeamIdentifier as String] as? String)
    }

    func blockableApps() -> [NSRunningApplication] {
        NSWorkspace.shared.runningApplications
            .filter { $0.activationPolicy == .regular }
            .filter { Self.identity(of: $0).map(BlockList.canBlock) ?? false }
            .sorted { ($0.localizedName ?? "") < ($1.localizedName ?? "") }
    }

    func block(_ app: NSRunningApplication, minutes: Double) {
        guard let identity = Self.identity(of: app),
              list.block(identity, until: Date().addingTimeInterval(minutes * 60)) else { return }
        // Ask first so the student can save, then insist.
        app.terminate()
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self] in
            guard let self, !app.isTerminated, self.list.isBlocked(identity) else { return }
            app.forceTerminate()
        }
    }

    func unblockAll() { list.unblockAll() }
}
