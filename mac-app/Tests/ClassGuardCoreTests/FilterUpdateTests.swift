import XCTest
@testable import ClassGuardCore

final class FilterUpdateTests: XCTestCase {
    private func may(_ time: FilterUpdate, uptime: Double = 7200, idle: Double = 3, isLocked: Bool = false, waited: Double = 0) -> Bool {
        time.mayReplace(uptime: uptime, idle: idle, isLocked: isLocked, waited: waited)
    }

    func testANewFilterWaitsForAQuietMoment() {
        XCTAssertFalse(may(.quiet), "someone is using it")
        XCTAssertTrue(may(.quiet, uptime: 60), "just started")
        XCTAssertTrue(may(.quiet, idle: 300), "left alone")
        XCTAssertTrue(may(.quiet, isLocked: true))
        XCTAssertTrue(may(.quiet, waited: 86_400), "not forever")
    }

    func testNeverDuringSchoolUnlessAskedTo() {
        XCTAssertFalse(may(.later, uptime: 60, idle: 900, isLocked: true, waited: 30 * 86_400))
        XCTAssertTrue(may(.now))
    }
}
