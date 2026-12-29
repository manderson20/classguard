import Foundation

/// School hours on one weekday, by this Mac's own clock.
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
    public var seconds: Int

    public init(day: String, id: String, name: String, seconds: Int) {
        self.day = day
        self.id = id
        self.name = name
        self.seconds = seconds
    }
}

public struct AppUseBatch: Codable, Equatable {
    public var batch: String
    public var entries: [AppUseEntry]
}

public enum AppUse {
    /// Longer than this without the keyboard, mouse or trackpad doesn't count.
    public static let idleLimit: TimeInterval = 300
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

    /// Seconds to count since the last look. A long gap means that the Mac was
    /// asleep or its clock changed, so it counts as nothing.
    public static func countable(since last: Date?, now: Date) -> TimeInterval {
        guard let last else { return 0 }
        let elapsed = now.timeIntervalSince(last)
        return elapsed > 0 && elapsed <= interval * 3 ? elapsed : 0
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
    }

    /// Kept so that a Mac that restarts offline goes on as it was told.
    public var rule: AppUseRule = .off
    private var totals: [Total] = []
    private var sending: AppUseBatch?

    public init() {}

    public var isEmpty: Bool { totals.isEmpty && sending == nil }

    public mutating func add(day: String, id: String, name: String, seconds: Double) {
        guard seconds > 0 else { return }
        if let index = totals.firstIndex(where: { $0.day == day && $0.id == id }) {
            totals[index].seconds += seconds
            totals[index].name = name
        } else {
            totals.append(Total(day: day, id: id, name: name, seconds: seconds))
        }
    }

    /// What to send now: the batch that wasn't confirmed, or else a new one.
    public mutating func next(newID: () -> String = { UUID().uuidString }) -> AppUseBatch? {
        if let sending { return sending }
        var entries: [AppUseEntry] = []
        for index in totals.indices where entries.count < Self.batchSize {
            let whole = Int(totals[index].seconds)
            guard whole > 0 else { continue }
            entries.append(AppUseEntry(day: totals[index].day, id: totals[index].id, name: totals[index].name, seconds: whole))
            totals[index].seconds -= Double(whole)
        }
        guard !entries.isEmpty else { return nil }
        sending = AppUseBatch(batch: newID(), entries: entries)
        return sending
    }

    /// The server's answer to a check-in.
    public mutating func apply(rule: AppUseRule, received: String?, today: String) {
        self.rule = rule
        guard rule.record else {
            totals = []
            sending = nil
            return
        }
        if let received, sending?.batch == received { sending = nil }
        // Fractions of a second left over from earlier days.
        totals.removeAll { $0.day != today && $0.seconds < 1 }
    }

    /// Drops what the server would refuse, on a Mac that has been offline.
    public mutating func dropBefore(_ day: String) {
        totals.removeAll { $0.day < day }
    }
}
