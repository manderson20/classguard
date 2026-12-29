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

    func testSleepAndClockChangesCountAsNothing() {
        let now = date(28, 10)
        XCTAssertEqual(AppUse.countable(since: nil, now: now), 0)
        XCTAssertEqual(AppUse.countable(since: now.addingTimeInterval(-5), now: now), 5)
        XCTAssertEqual(AppUse.countable(since: now.addingTimeInterval(-3600), now: now), 0)
        XCTAssertEqual(AppUse.countable(since: now.addingTimeInterval(60), now: now), 0)
    }

    func testABatchStaysTheSameUntilTheServerHasIt() {
        var log = AppUseLog()
        XCTAssertNil(log.next())
        log.apply(rule: always, received: nil, today: "2026-12-28")
        log.add(day: "2026-12-28", id: "a", name: "A", seconds: 5.6)
        log.add(day: "2026-12-28", id: "a", name: "A", seconds: 5)
        let first = log.next { "1" }
        XCTAssertEqual(first, AppUseBatch(batch: "1", entries: [AppUseEntry(day: "2026-12-28", id: "a", name: "A", seconds: 10)]))

        log.add(day: "2026-12-28", id: "a", name: "A", seconds: 5)
        XCTAssertEqual(log.next { "2" }, first, "not confirmed yet")
        log.apply(rule: always, received: "0", today: "2026-12-28")
        XCTAssertEqual(log.next { "2" }, first, "another batch was confirmed")
        log.apply(rule: always, received: "1", today: "2026-12-28")
        XCTAssertEqual(log.next { "2" }?.entries.map(\.seconds), [5], "the fraction is kept for later")
    }

    func testALongListIsSentInParts() {
        var log = AppUseLog()
        for number in 0..<(AppUseLog.batchSize + 1) { log.add(day: "2026-12-28", id: "\(number)", name: "A", seconds: 5) }
        XCTAssertEqual(log.next { "1" }?.entries.count, AppUseLog.batchSize)
        log.apply(rule: always, received: "1", today: "2026-12-28")
        XCTAssertEqual(log.next { "2" }?.entries.count, 1)
    }

    func testTurningItOffForgetsWhatWasNotSent() {
        var log = AppUseLog()
        log.add(day: "2026-12-28", id: "a", name: "A", seconds: 5)
        _ = log.next()
        log.add(day: "2026-12-28", id: "b", name: "B", seconds: 5)
        log.apply(rule: .off, received: nil, today: "2026-12-28")
        XCTAssertTrue(log.isEmpty)
    }

    func testOldDaysAreDropped() {
        var log = AppUseLog()
        log.add(day: "2026-11-01", id: "a", name: "A", seconds: 5)
        log.add(day: "2026-12-28", id: "a", name: "A", seconds: 6)
        log.dropBefore("2026-11-28")
        XCTAssertEqual(log.next()?.entries.map(\.seconds), [6])
    }

    func testTheLogSurvivesARestart() throws {
        var log = AppUseLog()
        log.apply(rule: AppUseRule(record: true, hours: [SchoolDay(day: 1, start: "08:00", end: "15:00")]), received: nil, today: "2026-12-28")
        log.add(day: "2026-12-28", id: "a", name: "A", seconds: 5)
        _ = log.next()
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
