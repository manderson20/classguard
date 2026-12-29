import Foundation

/// What the server sends back each time this Mac checks in.
public struct ServerSettings: Codable, Equatable {
    public var gateEnabled: Bool
    public var organizationName: String
    public var unlockCodeHash: String?
    // Missing from servers older than 0.31.0.
    public var gateLocation: Bool?
    // Missing from servers older than 0.32.0.
    public var gateAdministrators: Bool?
    /// Seconds between location reports. nil: this Mac isn't asked for any.
    public var locationEvery: Double?
    public var isLost: Bool?

    enum CodingKeys: String, CodingKey {
        case gateEnabled = "gate_enabled"
        case organizationName = "organization_name"
        case unlockCodeHash = "unlock_code_hash"
        case gateLocation = "gate_location"
        case gateAdministrators = "gate_administrators"
        case locationEvery = "location_every"
        case isLost = "is_lost"
    }

    public init(gateEnabled: Bool, organizationName: String, unlockCodeHash: String?,
                gateLocation: Bool? = nil, gateAdministrators: Bool? = nil, locationEvery: Double? = nil, isLost: Bool? = nil) {
        self.gateEnabled = gateEnabled
        self.organizationName = organizationName
        self.unlockCodeHash = unlockCodeHash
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
    }

    public init(serialNumber: String, computerName: String?, consoleUser: String, osVersion: String,
                appVersion: String?, screenRecording: Bool?, hasProfile: Bool, updateError: String?,
                locationStatus: LocationStatus?, location: LocationReport?) {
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
    }
}

/// Chooses between the server's settings and the ones in the profile.
///
/// The server's answer is kept in memory only. A copy on disk would belong to
/// the student, who could edit it and then block the server.
public struct GateSettings: Equatable {
    public var gateEnabled: Bool
    /// Also wait for Location. Only the server can turn this on.
    public var gateLocation: Bool
    /// Cover the screen for administrators of the Mac too. Only the server can
    /// turn this on.
    public var gateAdministrators: Bool
    public var organizationName: String
    public var unlockCodeHash: String?

    /// - Parameter waiting: this Mac has just started and may still hear from
    ///   its server. Holding the pop-up back avoids a flash of it on a Mac
    ///   where the server has turned it off.
    public static func resolve(server: ServerSettings?, profile: GateSettings, waiting: Bool) -> GateSettings {
        if let server {
            return GateSettings(gateEnabled: server.gateEnabled, organizationName: server.organizationName,
                                unlockCodeHash: server.unlockCodeHash, gateLocation: server.gateLocation ?? false,
                                gateAdministrators: server.gateAdministrators ?? false)
        }
        var settings = profile
        if waiting { settings.gateEnabled = false }
        return settings
    }

    public init(gateEnabled: Bool, organizationName: String, unlockCodeHash: String?, gateLocation: Bool = false,
                gateAdministrators: Bool = false) {
        self.gateAdministrators = gateAdministrators
        self.gateEnabled = gateEnabled
        self.gateLocation = gateLocation
        self.organizationName = organizationName
        self.unlockCodeHash = unlockCodeHash
    }
}
