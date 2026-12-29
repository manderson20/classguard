import XCTest
@testable import ClassGuardCore

final class GatePolicyTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_000_000)

    private func state(enabled: Bool = true, granted: Bool = false, pausedUntil: Date? = nil,
                       exam: Bool = false, opened: Bool = false, front: String? = "com.google.Chrome") -> GateState {
        GatePolicy.state(for: GateInputs(step: enabled && !granted ? .screenRecording : nil, pausedUntil: pausedUntil,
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

    private func list(_ id: String) -> BlockList {
        var list = BlockList()
        list.replace(with: [.init(id: id, name: "App", seconds: 60)], now: now)
        return list
    }

    func testBlockExpires() {
        let list = list("com.example.Game")
        XCTAssertTrue(list.isBlocked(["com.example.game"], now: now))
        XCTAssertFalse(list.isBlocked(["com.example.game"], now: now.addingTimeInterval(60)))
        XCTAssertFalse(list.isEmpty(now: now))
        XCTAssertTrue(list.isEmpty(now: now.addingTimeInterval(60)))
    }

    func testEitherIDIsEnough() {
        XCTAssertTrue(list("com.example.game").isBlocked(["com.changed", "com.example.game"], now: now))
        XCTAssertFalse(list("com.example.game").isBlocked(["com.example.other", nil], now: now))
    }

    func testTheServersListReplacesTheOldOne() {
        var list = list("com.example.game")
        list.replace(with: [], now: now)
        XCTAssertFalse(list.isBlocked(["com.example.game"], now: now))
    }

    func testEssentialAppsCannotBeBlocked() {
        for id in ["com.apple.finder", "com.apple.systempreferences", "com.apple.voiceover", GatePolicy.appBundleID] {
            XCTAssertFalse(list(id).isBlocked([id], now: now))
        }
    }
}

final class GateSettingsTests: XCTestCase {
    private let profile = GateSettings(gateEnabled: true, organizationName: "Profile School", unlockCodeHash: "aa", gateLocation: true)

    func testServerSettingsWinOverTheProfile() {
        let server = ServerSettings(gateEnabled: false, organizationName: "Server School", unlockCodeHash: "bb")
        XCTAssertEqual(GateSettings.resolve(server: server, profile: profile, waiting: false),
                       GateSettings(gateEnabled: false, organizationName: "Server School", unlockCodeHash: "bb"))
    }

    func testProfileIsUsedWhenTheServerCannotBeReached() {
        XCTAssertEqual(GateSettings.resolve(server: nil, profile: profile, waiting: false), profile)
    }

    func testPopUpIsHeldBackWhileWaitingForTheServer() {
        let settings = GateSettings.resolve(server: nil, profile: profile, waiting: true)
        XCTAssertFalse(settings.gateEnabled)
        XCTAssertFalse(settings.gateLocation)
    }

    func testReadsTheServersAnswer() throws {
        let json = #"{"gate_enabled":true,"organization_name":"Example School","unlock_code_hash":null}"#
        XCTAssertEqual(try JSONDecoder().decode(ServerSettings.self, from: Data(json.utf8)),
                       ServerSettings(gateEnabled: true, organizationName: "Example School", unlockCodeHash: nil))
    }

    // backend/test/macApp.test.js checks the same value.
    func testHashMatchesTheServer() {
        XCTAssertEqual(UnlockCode.hash("example-code-123"), "a38a15f3f1dc95c671744b8643bbb0bdfea2f6455486b964b7890ac5abbd0c47")
    }
}
