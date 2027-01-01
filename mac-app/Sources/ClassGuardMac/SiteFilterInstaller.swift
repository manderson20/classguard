import ClassGuardCore
import Foundation
import NetworkExtension
import os
import SystemExtensions

/// Asks macOS to load the filter that is inside this app. With the school's
/// profile from an MDM, nobody has to approve it.
@MainActor
final class SiteFilterInstaller: NSObject {
    nonisolated static let filterID = "org.classguard.mac.filter"
    private static let bundled = Bundle.main.bundleURL
        .appendingPathComponent("Contents/Library/SystemExtensions/\(filterID).systemextension")

    static let removeArgument = "--remove-filter"

    /// What keeps the filter from starting, for the list of Macs in ClassGuard.
    private(set) var problem: String? { didSet { if problem != oldValue { onChange?() } } }
    /// nil when the school doesn't use the filter, or macOS hasn't answered yet.
    private(set) var isLoaded: Bool? { didSet { if isLoaded != oldValue { onChange?() } } }
    /// macOS wants a restart to finish updating the filter.
    private(set) var needsRestart = false { didSet { if needsRestart != oldValue { onChange?() } } }
    var onChange: (() -> Void)?
    /// Since when a new version waits until it may replace the old one.
    private var waitingSince: Date? { didSet { if (waitingSince == nil) != (oldValue == nil) { onChange?() } } }
    /// From the server.
    var updateTime = FilterUpdate.later
    /// For the list of Macs in ClassGuard.
    var update: String? { needsRestart ? "restart" : waitingSince != nil ? "waiting" : nil }
    private var isRemoving = false
    private var nextTry = Date.distantPast
    private let log = Logger(subsystem: "org.classguard.mac", category: "site-filter")

    /// Called often. Loads the filter once, and again a while after a failure.
    func startIfNeeded() {
        guard Config.usesSiteFilter else {
            problem = nil; isLoaded = nil; needsRestart = false; waitingSince = nil; nextTry = .distantPast
            return
        }
        guard Date() >= nextTry, waitingSince == nil || mayReplace else { return }
        guard FileManager.default.fileExists(atPath: Self.bundled.path) else {
            problem = "This copy of the app has no site filter in it."
            return
        }
        // Until macOS answers.
        nextTry = Date().addingTimeInterval(600)
        let request = OSSystemExtensionRequest.activationRequest(forExtensionWithIdentifier: Self.filterID, queue: .main)
        request.delegate = self
        OSSystemExtensionManager.shared.submitRequest(request)
    }

    private var mayReplace: Bool {
        updateTime.mayReplace(uptime: ProcessInfo.processInfo.systemUptime, idle: Session.idle ?? 0, isLocked: Session.isLocked,
                              waited: waitingSince.map { Date().timeIntervalSince($0) } ?? 0)
    }

    /// For uninstall.sh: turns the filter off, unloads it, and quits.
    func removeAndExit() {
        isRemoving = true
        Task { @MainActor in
            let manager = NEFilterManager.shared()
            if (try? await manager.loadFromPreferences()) != nil { try? await manager.removeFromPreferences() }
            let request = OSSystemExtensionRequest.deactivationRequest(forExtensionWithIdentifier: Self.filterID, queue: .main)
            request.delegate = self
            OSSystemExtensionManager.shared.submitRequest(request)
        }
    }

    private func loaded(afterRestart: Bool) {
        if isRemoving { print(afterRestart ? "removed after a restart" : "removed"); exit(0) }
        nextTry = .distantFuture
        isLoaded = true
        problem = nil
        waitingSince = nil
        needsRestart = afterRestart
        // The profile turns the filter on by itself.
        guard !Config.hasProfile else { return }
        Task { @MainActor in
            do {
                let manager = NEFilterManager.shared()
                try await manager.loadFromPreferences()
                let configuration = manager.providerConfiguration ?? NEFilterProviderConfiguration()
                configuration.filterSockets = true
                configuration.filterPackets = false
                configuration.filterDataProviderBundleIdentifier = Self.filterID
                manager.providerConfiguration = configuration
                manager.localizedDescription = "ClassGuard"
                manager.isEnabled = true
                try await manager.saveToPreferences()
            } catch { failed(error) }
        }
    }

    private func failed(_ error: Error) {
        if isRemoving { print(error.localizedDescription); exit(1) }
        if waitingSince != nil, (error as? OSSystemExtensionError)?.code == .requestCanceled {
            // Held back below. The old filter is still working.
            nextTry = .distantPast
            isLoaded = true
            problem = nil
            return
        }
        nextTry = Date().addingTimeInterval(600)
        isLoaded = false
        problem = (error as? OSSystemExtensionError)?.code == .forbiddenBySystemPolicy
            ? "This Mac's MDM refuses it. Download the Mac profile again and push it." : error.localizedDescription
        log.error("\(error.localizedDescription, privacy: .public)")
    }
}

extension SiteFilterInstaller: OSSystemExtensionRequestDelegate {
    // Only called when the version differs. This app's filter wins, also when an
    // update was taken back.
    nonisolated func request(_ request: OSSystemExtensionRequest, actionForReplacingExtension existing: OSSystemExtensionProperties,
                             withExtension ext: OSSystemExtensionProperties) -> OSSystemExtensionRequest.ReplacementAction {
        MainActor.assumeIsolated {
            // One that isn't running has nothing to interrupt.
            guard existing.isEnabled, !mayReplace else { return .replace }
            waitingSince = waitingSince ?? Date()
            log.notice("the new filter waits until school is out and nobody uses this Mac")
            return .cancel
        }
    }

    nonisolated func requestNeedsUserApproval(_ request: OSSystemExtensionRequest) {
        MainActor.assumeIsolated { isLoaded = false; problem = "Waiting for an administrator to allow it in System Settings. The profile from an MDM does this by itself." }
    }

    nonisolated func request(_ request: OSSystemExtensionRequest, didFinishWithResult result: OSSystemExtensionRequest.Result) {
        MainActor.assumeIsolated { loaded(afterRestart: result == .willCompleteAfterReboot) }
    }

    nonisolated func request(_ request: OSSystemExtensionRequest, didFailWithError error: Error) {
        MainActor.assumeIsolated { failed(error) }
    }
}
