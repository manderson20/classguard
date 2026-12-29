import Foundation

/// Whether this app may read the Mac's location. The server checks the names.
public enum LocationStatus: String, Codable, Equatable {
    case granted, denied
    case notAsked = "not_asked"
    /// Location Services is off for the whole Mac.
    case servicesOff = "services_off"
}

public struct LocationReport: Codable, Equatable {
    public var latitude: Double
    public var longitude: Double
    /// Metres.
    public var accuracy: Double
    /// Seconds since it was measured. The Mac's clock may be wrong.
    public var age: Double

    public init(latitude: Double, longitude: Double, accuracy: Double, age: Double) {
        self.latitude = latitude
        self.longitude = longitude
        self.accuracy = accuracy
        self.age = age
    }
}

/// Decides when to measure, and holds a location until the server has it.
/// Nothing is measured or kept unless the server is asking.
public struct LocationSchedule {
    private struct Fix { var latitude, longitude, accuracy: Double; var takenAt, receivedAt: Date }

    /// Without Wi-Fi to go by, macOS can answer with the middle of the time zone.
    public static let maxAccuracy = 10_000.0
    private static let timeout: TimeInterval = 120

    private var every: TimeInterval?
    private var pending: Fix?
    private var lastFixAt: Date?
    private var measuringSince: Date?

    public init() {}

    /// Call after each check-in. True when it's time to measure.
    public mutating func update(every: TimeInterval?, authorized: Bool, now: Date = Date()) -> Bool {
        self.every = every
        guard let every else {
            self = LocationSchedule()
            return false
        }
        guard authorized else { return false }
        if let since = measuringSince, now.timeIntervalSince(since) < Self.timeout { return false }
        if let last = lastFixAt, now.timeIntervalSince(last) < every { return false }
        measuringSince = now
        return true
    }

    /// True when there is something new to send.
    public mutating func measured(latitude: Double, longitude: Double, accuracy: Double, takenAt: Date, now: Date = Date()) -> Bool {
        measuringSince = nil
        guard every != nil, accuracy >= 0, accuracy <= Self.maxAccuracy else { return false }
        pending = Fix(latitude: latitude, longitude: longitude, accuracy: accuracy, takenAt: takenAt, receivedAt: now)
        lastFixAt = now
        return true
    }

    /// Tried again after the next check-in.
    public mutating func failed() { measuringSince = nil }

    public func report(now: Date = Date()) -> LocationReport? {
        pending.map {
            LocationReport(latitude: $0.latitude, longitude: $0.longitude, accuracy: $0.accuracy,
                           age: max(0, now.timeIntervalSince($0.takenAt)))
        }
    }

    /// The server has the report made at this time. A newer one still has to go.
    public mutating func sent(reportedAt: Date) {
        if let fix = pending, fix.receivedAt <= reportedAt { pending = nil }
    }
}
