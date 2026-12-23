import XCTest
@testable import ClassGuardCore

final class GatePolicyTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_000_000)

    private func state(enabled: Bool = true, granted: Bool = false, pausedUntil: Date? = nil,
                       exam: Bool = false, opened: Bool = false, front: String? = "com.google.Chrome") -> GateState {
        GatePolicy.state(for: GateInputs(enabled: enabled, permissionGranted: granted, pausedUntil: pausedUntil,
                                         examRunning: exam, settingsOpened: opened, frontmostBundleID: front, now: now))
    }

    func testCoversUntilPermissionIsGiven() {
        XCTAssertEqual(state(), .covering)
        XCTAssertEqual(state(granted: true), .hidden)
    }

    func testStaysOffWithoutProfile() { XCTAssertEqual(state(enabled: false), .hidden) }

    func testNeverCoversAnExam() {
        XCTAssertEqual(state(exam: true), .hidden)
        XCTAssertEqual(state(exam: true, opened: true), .hidden)
    }

    func testPauseEnds() {
        XCTAssertEqual(state(pausedUntil: now.addingTimeInterval(1)), .hidden)
        XCTAssertEqual(state(pausedUntil: now), .covering)
    }

    func testOnlySettingsIsUsableDuringSetup() {
        XCTAssertEqual(state(opened: true, front: "com.apple.systempreferences"), .behindSettings)
        XCTAssertEqual(state(opened: true, front: nil), .behindSettings)
        XCTAssertEqual(state(opened: true, front: "com.google.Chrome"), .covering)
    }

    func testOpeningSettingsWithoutTheButtonStaysCovered() {
        XCTAssertEqual(state(front: "com.apple.systempreferences"), .covering)
    }
}

final class UnlockCodeTests: XCTestCase {
    func testCode() {
        let hash = UnlockCode.hash("correct-horse")
        XCTAssertTrue(UnlockCode.matches("correct-horse", storedHash: hash.uppercased()))
        XCTAssertFalse(UnlockCode.matches("wrong-horse-1", storedHash: hash))
        XCTAssertFalse(UnlockCode.matches("correct-horse", storedHash: nil))
        XCTAssertFalse(UnlockCode.matches("", storedHash: ""))
        XCTAssertFalse(UnlockCode.matches("1234", storedHash: UnlockCode.hash("1234")))
    }
}

final class BlockListTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_000_000)
    private let game = AppIdentity(signingID: "com.example.game", teamID: "TEAM123456")

    func testBlockExpires() {
        var list = BlockList()
        XCTAssertTrue(list.block(game, until: now.addingTimeInterval(60)))
        XCTAssertTrue(list.isBlocked(game, now: now))
        XCTAssertFalse(list.isBlocked(game, now: now.addingTimeInterval(60)))
        XCTAssertFalse(list.hasActiveBlocks(now: now.addingTimeInterval(60)))
    }

    func testAnotherDeveloperWithTheSameNameIsNotBlocked() {
        var list = BlockList()
        list.block(game, until: now.addingTimeInterval(60))
        XCTAssertFalse(list.isBlocked(AppIdentity(signingID: "com.example.game", teamID: "OTHER12345"), now: now))
    }

    func testEssentialAppsCannotBeBlocked() {
        var list = BlockList()
        for id in ["com.apple.finder", "com.apple.systempreferences", "com.apple.VoiceOver", GatePolicy.appBundleID] {
            let app = AppIdentity(signingID: id, teamID: nil)
            XCTAssertFalse(list.block(app, until: now.addingTimeInterval(60)))
            XCTAssertFalse(list.isBlocked(app, now: now))
        }
    }
}
