import ClassGuardCore
import CoreLocation

/// Finds this Mac, but only while the server is asking for it.
@MainActor
final class LocationReporter: NSObject, CLLocationManagerDelegate {
    /// nil until macOS has answered.
    private(set) var status: LocationStatus?
    var onStatus: (() -> Void)?
    /// A new location is ready to send.
    var onLocation: (() -> Void)?

    private let manager = CLLocationManager()
    private var schedule = LocationSchedule()
    private var asked = false

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
        refreshStatus()
    }

    var report: LocationReport? { schedule.report() }
    func sent(reportedAt: Date) { schedule.sent(reportedAt: reportedAt) }

    /// Shows macOS's own question. It does nothing once it has been answered.
    func requestPermission() {
        asked = true
        manager.requestAlwaysAuthorization()
    }

    func apply(every: TimeInterval?) {
        if schedule.update(every: every, authorized: status == .granted) { manager.requestLocation() }
        // Asked for without the setup screen, such as when a Mac was just marked lost.
        if every != nil, status == .notAsked, !asked { requestPermission() }
        refreshStatus()
    }

    private func refreshStatus() {
        Task { @MainActor in
            // This call can block, so it stays off the main thread.
            let enabled = await Task.detached { CLLocationManager.locationServicesEnabled() }.value
            let next: LocationStatus
            switch manager.authorizationStatus {
            case .authorizedAlways: next = .granted
            case .notDetermined: next = enabled ? .notAsked : .servicesOff
            default: next = enabled ? .denied : .servicesOff
            }
            guard next != status else { return }
            status = next
            onStatus?()
        }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor in self.refreshStatus() }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let last = locations.last else { return }
        let (latitude, longitude) = (last.coordinate.latitude, last.coordinate.longitude)
        let (accuracy, takenAt) = (last.horizontalAccuracy, last.timestamp)
        Task { @MainActor in
            if self.schedule.measured(latitude: latitude, longitude: longitude, accuracy: accuracy, takenAt: takenAt) {
                self.onLocation?()
            }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        Task { @MainActor in self.schedule.failed() }
    }
}
