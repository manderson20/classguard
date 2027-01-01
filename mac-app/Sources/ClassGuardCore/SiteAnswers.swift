import Foundation

/// Asks whether a site may open. Without a host: whether to filter at all.
public struct SiteQuestion: Codable {
    public var serialNumber: String
    public var host: String?
    /// The ID the app was signed with.
    public var app: String?

    enum CodingKeys: String, CodingKey {
        case serialNumber = "serial_number"
        case host, app
    }

    public init(serialNumber: String, host: String? = nil, app: String? = nil) {
        self.serialNumber = serialNumber
        self.host = host
        self.app = app
    }
}

public struct SiteAnswer: Codable, Equatable {
    public var on: Bool
    /// Also filter administrators of this Mac.
    public var administrators: Bool?
    /// Changes with the student's rules.
    public var rev: String?
    public var blocked: Bool?
    /// How long this may be remembered.
    public var seconds: Double?
}

/// What the server said about the sites this Mac connected to lately.
///
/// Everything is let through when in doubt: before the server has answered, when
/// it can't be reached, and for administrators. A filter that is in the way of a
/// Mac without a connection to the school would leave it without internet.
public struct SiteAnswers {
    public enum Decision: Equatable { case allow, block, ask }

    /// After a question went unanswered, so that not every site has to wait.
    public static let pauseAfterFailure: TimeInterval = 20
    private static let mostRemembered = 5000

    public private(set) var isOn = false
    private var filtersAdministrators = false
    private var rev: String?
    private var pausedUntil = Date.distantPast
    private var remembered: [String: (blocked: Bool, until: Date)] = [:]

    public init() {}

    private static func key(_ host: String, _ app: String?) -> String { "\(host)|\(app ?? "")" }

    /// - Parameter administrator: nil when it hasn't been looked up yet.
    public func decide(host: String, app: String?, administrator: Bool?, now: Date = Date()) -> Decision {
        guard isOn, now >= pausedUntil else { return .allow }
        guard let administrator else { return .ask }
        if administrator, !filtersAdministrators { return .allow }
        guard let known = remembered[Self.key(host, app)], known.until > now else { return .ask }
        return known.blocked ? .block : .allow
    }

    public mutating func received(_ answer: SiteAnswer, host: String? = nil, app: String? = nil, now: Date = Date()) {
        pausedUntil = .distantPast
        isOn = answer.on
        filtersAdministrators = answer.administrators ?? false
        if answer.rev != rev || remembered.count >= Self.mostRemembered { remembered = [:] }
        rev = answer.rev
        if let host, let blocked = answer.blocked {
            remembered[Self.key(host, app)] = (blocked, now.addingTimeInterval(answer.seconds ?? 60))
        }
    }

    public mutating func failed(now: Date = Date()) {
        pausedUntil = now.addingTimeInterval(Self.pauseAfterFailure)
    }
}
