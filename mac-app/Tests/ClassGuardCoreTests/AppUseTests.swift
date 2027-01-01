import XCTest
@testable import ClassGuardCore

final class AppUseTests: XCTestCase {
    private var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Chicago")!
        return calendar
    }
    /// December 2026. The 28th is a Monday.
    private func date(_ day: Int, _ hour: Int, _ minute: Int = 0) -> Date {
        calendar.date(from: DateComponents(year: 2026, month: 12, day: day, hour: hour, minute: minute))!
    }
    private let always = AppUseRule(record: true, hours: nil)

    func testTheSchoolPicksWhen() {
        XCTAssertTrue(always.allows(date(27, 3), calendar: calendar))
        XCTAssertFalse(AppUseRule.off.allows(date(28, 10), calendar: calendar))
        XCTAssertFalse(AppUseRule(record: true, hours: []).allows(date(28, 10), calendar: calendar), "no bell schedule")

        let hours = AppUseRule(record: true, hours: [SchoolDay(day: 1, start: "08:05", end: "15:10")])
        XCTAssertFalse(hours.allows(date(28, 8, 4), calendar: calendar))
        XCTAssertTrue(hours.allows(date(28, 8, 5), calendar: calendar))
        XCTAssertTrue(hours.allows(date(28, 15, 9), calendar: calendar))
        XCTAssertFalse(hours.allows(date(28, 15, 10), calendar: calendar))
        XCTAssertFalse(hours.allows(date(29, 10), calendar: calendar), "Tuesday")
    }

    func testDaysFollowTheMacsOwnClock() {
        XCTAssertEqual(AppUse.day(date(28, 23, 30), calendar: calendar), "2026-12-28")
    }

    func testOnlyTimeThatWasSeenCounts() {
        XCTAssertEqual(AppUse.countable(since: nil, now: 1000), 0)
        XCTAssertEqual(AppUse.countable(since: 995, now: 1000), 5)
        XCTAssertEqual(AppUse.countable(since: 900, now: 1000), 0)
    }

    func testWatchingCountsButNotAllNight() {
        let limits = IdleLimits()
        XCTAssertTrue(limits.isInUse(idle: 599, displayKeptOn: false))
        XCTAssertFalse(limits.isInUse(idle: 600, displayKeptOn: false))
        XCTAssertTrue(limits.isInUse(idle: 90 * 60, displayKeptOn: true), "a film")
        XCTAssertFalse(limits.isInUse(idle: 8 * 3600, displayKeptOn: true), "left on overnight")
    }

    func testTheSchoolSetsHowLongWithoutATouchCounts() {
        XCTAssertEqual(IdleLimits(usual: nil, watching: nil), IdleLimits(), "an older server")
        let limits = IdleLimits(usual: 300, watching: 3600)
        XCTAssertFalse(limits.isInUse(idle: 300, displayKeptOn: false))
        XCTAssertFalse(limits.isInUse(idle: 3600, displayKeptOn: true))
        XCTAssertEqual(IdleLimits(usual: 0, watching: -1).usual, 60)
        XCTAssertEqual(IdleLimits(usual: 1800, watching: 60).watching, 1800, "never shorter than the usual one")
    }

    func testAWrongClockIsCorrected() {
        let now = date(28, 10)
        XCTAssertEqual(AppUse.clockOffset(server: nil, now: now), 0, "an older server")
        XCTAssertEqual(AppUse.clockOffset(server: now.timeIntervalSince1970 + 30, now: now), 0)
        XCTAssertEqual(AppUse.clockOffset(server: now.timeIntervalSince1970 - 86_400, now: now), -86_400)
    }

    private func use(_ log: inout AppUseLog, _ id: String, from start: Date, seconds: Int) {
        for second in stride(from: 5, through: seconds, by: 5) {
            log.add(at: start.addingTimeInterval(Double(second)), id: id, name: id.uppercased(), seconds: 5, calendar: calendar)
        }
    }
    private func session(_ id: String, _ start: Date, _ end: Date) -> AppSession {
        AppSession(day: AppUse.day(start, calendar: calendar), id: id, start: Int(start.timeIntervalSince1970), end: Int(end.timeIntervalSince1970))
    }

    func testABatchStaysTheSameUntilTheServerHasIt() {
        let start = date(28, 10)
        var log = AppUseLog()
        XCTAssertNil(log.next(now: start))
        log.apply(rule: always, received: nil, today: "2026-12-28")
        log.add(at: start, id: "a", name: "A", seconds: 5.6, calendar: calendar)
        log.add(at: start, id: "a", name: "A", seconds: 5, calendar: calendar)
        log.addBackground(at: start, id: "b", name: "B", seconds: 5, calendar: calendar)
        let first = log.next(now: start) { "1" }
        XCTAssertEqual(first, AppUseBatch(batch: "1", entries: [
            AppUseEntry(day: "2026-12-28", id: "a", name: "A", seconds: 10),
            AppUseEntry(day: "2026-12-28", id: "b", name: "B", seconds: 0, background: 5)]))

        log.add(at: start, id: "a", name: "A", seconds: 5, calendar: calendar)
        XCTAssertEqual(log.next(now: start) { "2" }, first, "not confirmed yet")
        log.apply(rule: always, received: "0", today: "2026-12-28")
        XCTAssertEqual(log.next(now: start) { "2" }, first, "another batch was confirmed")
        log.apply(rule: always, received: "1", today: "2026-12-28")
        XCTAssertEqual(log.next(now: start) { "2" }?.entries.map(\.seconds), [5], "the fraction is kept for later")
    }

    func testTheTimelineHasOneAppForEachMinute() {
        var log = AppUseLog()
        let start = date(28, 10)
        use(&log, "a", from: start, seconds: 150)                          // 10:00:00 to 10:02:30
        use(&log, "b", from: start.addingTimeInterval(150), seconds: 10)   // a glance
        use(&log, "a", from: start.addingTimeInterval(160), seconds: 80)   // to 10:04
        use(&log, "b", from: start.addingTimeInterval(240), seconds: 120)  // to 10:06
        use(&log, "b", from: date(28, 11), seconds: 60)                    // after a break
        let batch = log.next(now: date(28, 12))
        XCTAssertEqual(batch?.sessions, [session("a", start, start.addingTimeInterval(240)),
                                         session("b", start.addingTimeInterval(240), start.addingTimeInterval(360)),
                                         session("b", date(28, 11), date(28, 11, 1))])
        XCTAssertEqual(batch?.entries.map(\.seconds), [230, 190], "the glance is in the totals")
        XCTAssertEqual(batch?.active, [session("", start, start.addingTimeInterval(360)),
                                       session("", date(28, 11), date(28, 11, 1))], "switching apps doesn't interrupt screen time")
    }

    func testLongSessionsGoOutInParts() {
        var log = AppUseLog()
        use(&log, "a", from: date(28, 10), seconds: 25 * 60)
        let sessions = log.next(now: date(28, 10, 25))?.sessions ?? []
        XCTAssertEqual(sessions.count, 2, "the last part is still going on")
        XCTAssertTrue(sessions.allSatisfy { $0.end - $0.start >= 600 && $0.end - $0.start < 720 })
    }

    func testMidnightStartsANewDay() {
        var log = AppUseLog()
        use(&log, "a", from: date(28, 23, 58), seconds: 240)
        let batch = log.next(now: date(29, 1))
        XCTAssertEqual(batch?.entries.map(\.day), ["2026-12-28", "2026-12-29"])
        XCTAssertEqual(batch?.entries.map(\.seconds).reduce(0, +), 240)
        XCTAssertEqual(batch?.sessions.map(\.day), ["2026-12-28", "2026-12-29"])
    }

    func testALongListIsSentInParts() {
        var log = AppUseLog()
        for number in 0..<(AppUseLog.batchSize + 1) { log.add(at: date(28, 10), id: "\(number)", name: "A", seconds: 5, calendar: calendar) }
        XCTAssertEqual(log.next(now: date(28, 10)) { "1" }?.entries.count, AppUseLog.batchSize)
        log.apply(rule: always, received: "1", today: "2026-12-28")
        XCTAssertEqual(log.next(now: date(28, 10)) { "2" }?.entries.count, 1)
    }

    func testTurningItOffForgetsWhatWasNotSent() {
        var log = AppUseLog()
        log.add(at: date(28, 10), id: "a", name: "A", seconds: 5, calendar: calendar)
        _ = log.next(now: date(28, 10))
        log.add(at: date(28, 10), id: "b", name: "B", seconds: 5, calendar: calendar)
        log.apply(rule: .off, received: nil, today: "2026-12-28")
        XCTAssertTrue(log.isEmpty)
    }

    func testOldDaysAreDropped() {
        var log = AppUseLog()
        log.add(at: date(1, 10), id: "a", name: "A", seconds: 5, calendar: calendar)
        log.add(at: date(28, 10), id: "a", name: "A", seconds: 6, calendar: calendar)
        log.dropBefore("2026-12-20")
        XCTAssertEqual(log.next(now: date(28, 10))?.entries.map(\.seconds), [6])
    }

    func testTheLogSurvivesARestart() throws {
        var log = AppUseLog()
        log.apply(rule: AppUseRule(record: true, hours: [SchoolDay(day: 1, start: "08:00", end: "15:00")]), received: nil, today: "2026-12-28")
        log.add(at: date(28, 10), id: "a", name: "A", seconds: 5, calendar: calendar)
        _ = log.next(now: date(28, 10))
        log.add(at: date(28, 10, 5), id: "b", name: "B", seconds: 5, calendar: calendar)
        XCTAssertEqual(try JSONDecoder().decode(AppUseLog.self, from: JSONEncoder().encode(log)), log)
    }

    func testReadsTheServersAnswer() throws {
        func settings(_ extra: String) throws -> ServerSettings {
            try JSONDecoder().decode(ServerSettings.self, from: Data((#"{"gate_enabled":true,"organization_name":"S""# + extra + "}").utf8))
        }
        XCTAssertNil(try settings("").recordAppUse, "an older server")
        let answer = try settings(#","record_app_use":true,"app_use_hours":[{"day":1,"start":"08:00","end":"15:10"}],"app_use_received":"x""#)
        XCTAssertEqual(answer.appUseHours, [SchoolDay(day: 1, start: "08:00", end: "15:10")])
        XCTAssertEqual(answer.appUseReceived, "x")
        XCTAssertNil(try settings(#","record_app_use":true,"app_use_hours":null"#).appUseHours)
    }

    func testOnlyAWellFormedKeyIsUsed() {
        let key = String(repeating: "0a", count: 32)
        XCTAssertEqual(Config.validDeviceKey(key + "\n"), key)
        XCTAssertNil(Config.validDeviceKey(""))
        XCTAssertNil(Config.validDeviceKey(key + "\nx"))
        XCTAssertNil(Config.validDeviceKey(key.uppercased()))
    }
}
