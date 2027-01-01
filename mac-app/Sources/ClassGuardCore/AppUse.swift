import Foundation

/// School hours on one weekday.
public struct SchoolDay: Codable, Equatable {
    /// 0 is Sunday.
    public var day: Int
    /// "08:00", in 24-hour time.
    public var start: String
    public var end: String

    public init(day: Int, start: String, end: String) {
        self.day = day
        self.start = start
        self.end = end
    }
}

/// When the school wants app use recorded.
public struct AppUseRule: Codable, Equatable {
    public var record: Bool
    /// nil: all the time. Empty: never, because there is no bell schedule.
    public var hours: [SchoolDay]?

    public static let off = AppUseRule(record: false, hours: nil)

    public init(record: Bool, hours: [SchoolDay]?) {
        self.record = record
        self.hours = hours
    }

    public func allows(_ date: Date, calendar: Calendar = AppUse.calendar) -> Bool {
        guard record else { return false }
        guard let hours else { return true }
        let now = calendar.dateComponents([.weekday, .hour, .minute], from: date)
        guard let weekday = now.weekday, let hour = now.hour, let minute = now.minute else { return false }
        // Both are zero-padded, so they compare in time order.
        let time = String(format: "%02d:%02d", hour, minute)
        return hours.contains { $0.day == weekday - 1 && $0.start <= time && time < $0.end }
    }
}

public struct AppUseEntry: Codable, Equatable {
    /// This Mac's calendar day, such as "2026-12-29".
    public var day: String
    public var id: String
    public var name: String
    /// In front, while someone was using this Mac.
    public var seconds: Int
    /// Open behind another app, while someone was using this Mac.
    public var background: Int

    enum CodingKeys: String, CodingKey {
        case day, id, name, seconds
        case background = "background_seconds"
    }

    public init(day: String, id: String, name: String, seconds: Int, background: Int = 0) {
        self.day = day
        self.id = id
        self.name = name
        self.seconds = seconds
        self.background = background
    }
}

/// An app that was in front from one time to another.
public struct AppSession: Codable, Equatable {
    public var day: String
    public var id: String
    /// Seconds since 1970.
    public var start: Int
    public var end: Int

    public init(day: String, id: String, start: Int, end: Int) {
        self.day = day
        self.id = id
        self.start = start
        self.end = end
    }
}

public struct AppUseBatch: Codable, Equatable {
    public var batch: String
    public var entries: [AppUseEntry]
    /// When each app was in front, to the minute.
    public var sessions: [AppSession]
    /// When someone was using this Mac, whatever the app. Their ID is empty.
    public var active: [AppSession]

    public init(batch: String, entries: [AppUseEntry], sessions: [AppSession] = [], active: [AppSession] = []) {
        self.batch = batch
        self.entries = entries
        self.sessions = sessions
        self.active = active
    }
}

/// How long without the keyboard, mouse or trackpad still counts. The school
/// sets it on the server.
public struct IdleLimits: Codable, Equatable {
    public var usual: TimeInterval = 600
    /// While an app keeps the display on, such as a video or a presentation.
    /// Not without end, so that a Mac nobody is at doesn't count all night.
    public var watching: TimeInterval = 2 * 3600

    public init() {}

    /// What the server says, if it makes sense.
    public init(usual: Double?, watching: Double?) {
        func limit(_ value: Double?, or other: TimeInterval) -> TimeInterval {
            value.map { min(max($0, 60), 12 * 3600) } ?? other
        }
        self.usual = limit(usual, or: self.usual)
        self.watching = max(self.usual, limit(watching, or: self.watching))
    }

    /// Whether someone is using this Mac, or watching it.
    /// - Parameter idle: seconds since the keyboard, mouse or trackpad was used.
    public func isInUse(idle: TimeInterval, displayKeptOn: Bool) -> Bool {
        idle < (displayKeptOn ? watching : usual)
    }
}

public enum AppUse {
    /// How often the app in front is looked at.
    public static let interval: TimeInterval = 5

    /// Always Gregorian, whatever calendar the Mac shows.
    public static var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .autoupdatingCurrent
        return calendar
    }

    public static func day(_ date: Date, calendar: Calendar = AppUse.calendar) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    /// Seconds to count since the last look. Both are times on a clock that
    /// nobody can set and that stops while the Mac sleeps. A long gap means that
    /// this app was held up, and nobody knows what was in front.
    public static func countable(since last: TimeInterval?, now: TimeInterval) -> TimeInterval {
        guard let last else { return 0 }
        let elapsed = now - last
        return elapsed > 0 && elapsed <= interval * 3 ? elapsed : 0
    }

    /// How far this Mac's clock is off, in seconds. Small differences are left
    /// alone, because the answer itself takes a moment to arrive.
    public static func clockOffset(server: Double?, now: Date) -> TimeInterval {
        guard let server else { return 0 }
        let offset = server - now.timeIntervalSince1970
        return abs(offset) < 120 ? 0 : offset
    }
}

/// When each app was in front, to the minute: for every minute, the app that was
/// in front longest. Someone who switches back and forth all day would fill the
/// server otherwise. Totals count every second (see AppUseLog).
struct AppTimeline: Codable, Equatable {
    /// Longer without use than this ends a session.
    static let longestGap = 60
    /// A long session is sent in parts, so that the server isn't far behind. It
    /// joins them again.
    static let longestPart = 600

    private var minute = 0
    private var apps: [AppSession] = []
    private var seconds: [Double] = []
    private var current: AppSession?
    private(set) var finished: [AppSession] = []

    var isEmpty: Bool { apps.isEmpty && current == nil && finished.isEmpty }

    mutating func add(at now: Date, day: String, id: String, seconds used: Double) {
        let end = Int(now.timeIntervalSince1970)
        // Ending on the minute belongs to the one before.
        closeMinute(before: (end - 1) / 60)
        if let index = apps.firstIndex(where: { $0.id == id && $0.day == day }) {
            apps[index].end = end
            seconds[index] += used
        } else {
            apps.append(AppSession(day: day, id: id, start: end - Int(used), end: end))
            seconds.append(used)
        }
    }

    /// Ends what is over by now.
    mutating func settle(now: Date) {
        let time = Int(now.timeIntervalSince1970)
        closeMinute(before: time / 60)
        if let current, abs(time - current.end) > Self.longestGap + 60 { finish() }
    }

    mutating func take(_ count: Int) -> [AppSession] {
        defer { finished.removeFirst(min(count, finished.count)) }
        return Array(finished.prefix(count))
    }

    mutating func dropBefore(_ day: String) { finished.removeAll { $0.day < day } }

    private mutating func closeMinute(before now: Int) {
        guard now != minute else { return }
        minute = now
        defer { apps = []; seconds = [] }
        guard let most = seconds.indices.max(by: { seconds[$0] < seconds[$1] }) else { return }
        let next = apps[most]
        if let last = current, last.id == next.id, last.day == next.day, next.start >= last.start,
           next.start - last.end <= Self.longestGap {
            current?.end = max(last.end, next.end)
        } else {
            finish()
            current = next
        }
        if let current, current.end - current.start >= Self.longestPart { finish() }
    }

    private mutating func finish() {
        if let current, current.end > current.start { finished.append(current) }
        current = nil
    }
}

/// App use that the server doesn't have yet.
///
/// What is being sent keeps its number and content until the server confirms
/// it, so a reply that gets lost can't count the same time twice.
public struct AppUseLog: Codable, Equatable {
    /// The server takes this many entries at a time.
    public static let batchSize = 200
    /// The server refuses anything older.
    public static let keepDays = 31

    private struct Total: Codable, Equatable {
        var day: String
        var id: String
        var name: String
        var seconds: Double
        var background: Double
    }

    /// Kept so that a Mac that restarts offline goes on as it was told.
    public var rule: AppUseRule = .off
    public var idleLimits = IdleLimits()
    private var totals: [Total] = []
    private var sending: AppUseBatch?
    private var timeline = AppTimeline()
    private var active = AppTimeline()
    /// Add this to this Mac's clock to get the server's. Kept for when it is offline.
    public var clockOffset: TimeInterval = 0

    public init() {}

    public var isEmpty: Bool { totals.isEmpty && sending == nil && timeline.isEmpty && active.isEmpty }

    /// The app in front was used for this long, until `now`.
    public mutating func add(at now: Date, id: String, name: String, seconds: Double, calendar: Calendar = AppUse.calendar) {
        guard seconds > 0 else { return }
        let day = AppUse.day(now, calendar: calendar)
        count(day: day, id: id, name: name) { $0.seconds += seconds }
        timeline.add(at: now, day: day, id: id, seconds: seconds)
        active.add(at: now, day: day, id: "", seconds: seconds)
    }

    /// An app was open behind another one for this long.
    public mutating func addBackground(at now: Date, id: String, name: String, seconds: Double, calendar: Calendar = AppUse.calendar) {
        guard seconds > 0 else { return }
        count(day: AppUse.day(now, calendar: calendar), id: id, name: name) { $0.background += seconds }
    }

    private mutating func count(day: String, id: String, name: String, _ change: (inout Total) -> Void) {
        let index = totals.firstIndex { $0.day == day && $0.id == id } ?? totals.endIndex
        if index == totals.endIndex { totals.append(Total(day: day, id: id, name: name, seconds: 0, background: 0)) }
        totals[index].name = name
        change(&totals[index])
    }

    /// What to send now: the batch that wasn't confirmed, or else a new one.
    public mutating func next(now: Date = Date(), newID: () -> String = { UUID().uuidString }) -> AppUseBatch? {
        timeline.settle(now: now)
        active.settle(now: now)
        if let sending { return sending }
        var entries: [AppUseEntry] = []
        for index in totals.indices where entries.count < Self.batchSize {
            let seconds = Int(totals[index].seconds), background = Int(totals[index].background)
            guard seconds > 0 || background > 0 else { continue }
            entries.append(AppUseEntry(day: totals[index].day, id: totals[index].id, name: totals[index].name,
                                       seconds: seconds, background: background))
            totals[index].seconds -= Double(seconds)
            totals[index].background -= Double(background)
        }
        let sessions = timeline.take(Self.batchSize)
        let used = active.take(Self.batchSize)
        guard !entries.isEmpty || !sessions.isEmpty || !used.isEmpty else { return nil }
        sending = AppUseBatch(batch: newID(), entries: entries, sessions: sessions, active: used)
        return sending
    }

    /// The server's answer to a check-in.
    public mutating func apply(rule: AppUseRule, received: String?, today: String) {
        self.rule = rule
        guard rule.record else {
            totals = []
            timeline = AppTimeline()
            active = AppTimeline()
            sending = nil
            return
        }
        if let received, sending?.batch == received { sending = nil }
        // Fractions of a second left over from earlier days.
        totals.removeAll { $0.day != today && $0.seconds < 1 && $0.background < 1 }
    }

    /// Drops what the server would refuse, on a Mac that has been offline.
    public mutating func dropBefore(_ day: String) {
        totals.removeAll { $0.day < day }
        timeline.dropBefore(day)
        active.dropBefore(day)
    }
}
