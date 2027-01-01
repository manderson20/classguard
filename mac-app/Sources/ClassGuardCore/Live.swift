import Foundation

/// The question this Mac keeps open on the server.
public struct LiveRequest: Codable {
    public var serialNumber: String
    /// The last answer this Mac acted on. nil: none yet.
    public var rev: String?

    enum CodingKeys: String, CodingKey {
        case serialNumber = "serial_number"
        case rev
    }

    public init(serialNumber: String, rev: String?) {
        self.serialNumber = serialNumber
        self.rev = rev
    }
}

/// Everything a teacher has turned on for this Mac, and what the server wants
/// back right now.
public struct LiveAnswer: Codable, Equatable {
    public struct Lock: Codable, Equatable {
        public var message: String?
        /// How long it lasts unless the server says otherwise. A length of time,
        /// because this Mac's clock can be wrong.
        public var seconds: Double
    }

    public struct BlockedApp: Codable, Equatable {
        public var id: String
        public var name: String
        public var seconds: Double
    }

    public enum ScreenSize: String, Codable { case full, thumb }

    public var rev: String
    public var lock: Lock?
    public var blockedApps: [BlockedApp]
    /// Close every browser except Google Chrome.
    public var chromeOnly: Bool
    public var sendScreen: ScreenSize?
    public var sendApps: Bool
    /// A message to show once.
    public var notice: String?

    enum CodingKeys: String, CodingKey {
        case rev, lock, notice
        case blockedApps = "blocked_apps"
        case chromeOnly = "chrome_only"
        case sendScreen = "send_screen"
        case sendApps = "send_apps"
    }
}

/// What the server asked for in its last answer.
public struct LiveReply: Codable {
    public struct Screen: Codable {
        public var dataURL: String
        public var size: LiveAnswer.ScreenSize

        enum CodingKeys: String, CodingKey {
            case dataURL = "data_url"
            case size
        }

        public init(jpeg: Data, size: LiveAnswer.ScreenSize) {
            dataURL = "data:image/jpeg;base64," + jpeg.base64EncodedString()
            self.size = size
        }
    }

    public struct App: Codable, Equatable {
        public var id: String
        public var name: String

        public init(id: String, name: String) {
            self.id = id
            self.name = name
        }
    }

    public var serialNumber: String
    public var screen: Screen?
    public var apps: [App]?

    enum CodingKeys: String, CodingKey {
        case serialNumber = "serial_number"
        case screen, apps
    }

    public init(serialNumber: String, screen: Screen? = nil, apps: [App]? = nil) {
        self.serialNumber = serialNumber
        self.screen = screen
        self.apps = apps
    }
}

/// A teacher's lock on this Mac.
public struct ScreenLock: Equatable {
    public var message: String?
    public var until: Date

    public init(message: String?, until: Date) {
        self.message = message
        self.until = until
    }

    public init(_ lock: LiveAnswer.Lock, now: Date = Date()) {
        self.init(message: lock.message, until: now.addingTimeInterval(lock.seconds))
    }

    /// Never for an administrator of this Mac, unless the server says to, and
    /// not before that is known.
    public func applies(administrator: Bool?, settings: GateSettings, now: Date = Date()) -> Bool {
        guard let administrator, !administrator || settings.gateAdministrators else { return false }
        return until > now
    }

    /// The server sends a lock again when something else changes, with the time
    /// that is left. Locking the Mac anew starts that time from the beginning.
    public func isSame(as other: ScreenLock) -> Bool {
        message == other.message && abs(until.timeIntervalSince(other.until)) < 10
    }
}

/// Tells the server that someone used Teacher Override, so that it unlocks the
/// student everywhere. It checks the code again.
public struct OverrideReport: Codable {
    public var serialNumber: String
    public var code: String

    enum CodingKeys: String, CodingKey {
        case serialNumber = "serial_number"
        case code
    }

    public init(serialNumber: String, code: String) {
        self.serialNumber = serialNumber
        self.code = code
    }
}
