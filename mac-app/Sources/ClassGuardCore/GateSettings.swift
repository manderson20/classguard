import Foundation

/// What the server sends back each time this Mac checks in.
public struct ServerSettings: Codable, Equatable {
    public var gateEnabled: Bool
    public var organizationName: String
    // Missing from servers older than 0.47.0, and for a Mac without its own key.
    public var staffCodes: StaffCodes?
    // Missing from servers older than 0.33.0.
    public var gateLocation: Bool?
    // Missing from servers older than 0.34.0.
    public var gateAdministrators: Bool?
    /// Seconds between location reports. nil: this Mac isn't asked for any.
    public var locationEvery: Double?
    public var isLost: Bool?
    // Missing from servers older than 0.47.0.
    public var recordAppUse: Bool?
    /// nil: all the time.
    public var appUseHours: [SchoolDay]?
    /// The batch of app use that the server has saved.
    public var appUseReceived: String?
    /// Seconds without a touch that still count as app use, and the same while a video plays.
    public var idleLimit: Double?
    public var watchingLimit: Double?
    /// When a new filter may replace the running one.
    public var filterUpdateTime: String?
    /// The server's clock, in seconds since 1970.
    public var serverTime: Double?

    enum CodingKeys: String, CodingKey {
        case gateEnabled = "gate_enabled"
        case organizationName = "organization_name"
        case staffCodes = "staff_codes"
        case gateLocation = "gate_location"
        case gateAdministrators = "gate_administrators"
        case locationEvery = "location_every"
        case isLost = "is_lost"
        case recordAppUse = "record_app_use"
        case appUseHours = "app_use_hours"
        case appUseReceived = "app_use_received"
        case idleLimit = "idle_limit"
        case watchingLimit = "watching_limit"
        case filterUpdateTime = "filter_update_time"
        case serverTime = "server_time"
    }

    public init(gateEnabled: Bool, organizationName: String,
                gateLocation: Bool? = nil, gateAdministrators: Bool? = nil, locationEvery: Double? = nil, isLost: Bool? = nil) {
        self.gateEnabled = gateEnabled
        self.organizationName = organizationName
        self.gateLocation = gateLocation
        self.gateAdministrators = gateAdministrators
        self.locationEvery = locationEvery
        self.isLost = isLost
    }
}

/// What this Mac reports each time it checks in.
public struct CheckIn: Codable {
    public var serialNumber: String
    public var computerName: String?
    public var consoleUser: String
    public var osVersion: String
    public var appVersion: String?
    /// nil when the Mac could not tell.
    public var screenRecording: Bool?
    public var hasProfile: Bool
    /// Why the last update did not go in, if it didn't.
    public var updateError: String?
    public var locationStatus: LocationStatus?
    /// Only when the server asked for it.
    public var location: LocationReport?
    /// Seconds since this Mac was last started, including time asleep.
    public var uptimeSeconds: Int?
    public var appUse: AppUseBatch?
    /// Why the filter for site names isn't running, if it should be.
    public var siteFilterError: String?
    /// "waiting" until the new filter may replace the old one, or "restart" when
    /// macOS wants one to finish that.
    public var filterUpdate: String?

    enum CodingKeys: String, CodingKey {
        case serialNumber = "serial_number"
        case computerName = "computer_name"
        case consoleUser = "console_user"
        case osVersion = "os_version"
        case appVersion = "app_version"
        case screenRecording = "screen_recording"
        case hasProfile = "has_profile"
        case updateError = "update_error"
        case locationStatus = "location_status"
        case location
        case uptimeSeconds = "uptime_seconds"
        case appUse = "app_use"
        case siteFilterError = "site_filter_error"
        case filterUpdate = "filter_update"
    }

    public init(serialNumber: String, computerName: String?, consoleUser: String, osVersion: String,
                appVersion: String?, screenRecording: Bool?, hasProfile: Bool, updateError: String?,
                locationStatus: LocationStatus?, location: LocationReport?,
                uptimeSeconds: Int? = nil, appUse: AppUseBatch? = nil,
                siteFilterError: String? = nil, filterUpdate: String? = nil) {
        self.serialNumber = serialNumber
        self.computerName = computerName
        self.consoleUser = consoleUser
        self.osVersion = osVersion
        self.appVersion = appVersion
        self.screenRecording = screenRecording
        self.hasProfile = hasProfile
        self.updateError = updateError
        self.locationStatus = locationStatus
        self.location = location
        self.uptimeSeconds = uptimeSeconds
        self.appUse = appUse
        self.siteFilterError = siteFilterError
        self.filterUpdate = filterUpdate
    }
}

/// Chooses between the server's settings and the ones in the profile.
///
/// The server's answer is kept in memory only. A copy on disk would belong to
/// the student, who could edit it and then block the server.
public struct GateSettings: Equatable {
    public var gateEnabled: Bool
    /// Also wait for Location.
    public var gateLocation: Bool
    /// Cover the screen for administrators of the Mac too.
    public var gateAdministrators: Bool
    public var organizationName: String

    /// - Parameter waiting: this Mac has just started and may still hear from
    ///   its server. Holding the pop-up back avoids a flash of it on a Mac
    ///   where the server has turned it off.
    public static func resolve(server: ServerSettings?, profile: GateSettings, waiting: Bool) -> GateSettings {
        if let server {
            return GateSettings(gateEnabled: server.gateEnabled, organizationName: server.organizationName,
                                gateLocation: server.gateLocation ?? false,
                                gateAdministrators: server.gateAdministrators ?? false)
        }
        var settings = profile
        if waiting {
            settings.gateEnabled = false
            settings.gateLocation = false
        }
        return settings
    }

    public init(gateEnabled: Bool, organizationName: String, gateLocation: Bool = false,
                gateAdministrators: Bool = false) {
        self.gateAdministrators = gateAdministrators
        self.gateEnabled = gateEnabled
        self.gateLocation = gateLocation
        self.organizationName = organizationName
    }
}
