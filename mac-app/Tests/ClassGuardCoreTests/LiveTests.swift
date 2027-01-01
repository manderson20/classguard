import XCTest
@testable import ClassGuardCore

final class LiveTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_000_000)

    private func settings(administrators: Bool = false) -> GateSettings {
        GateSettings(gateEnabled: false, organizationName: "School", unlockCodeHash: nil, gateAdministrators: administrators)
    }

    func testReadsTheServersAnswer() throws {
        let json = #"""
        {"rev":"abc","lock":{"message":null,"seconds":7200},
         "blocked_apps":[{"id":"com.example.game","name":"Game","seconds":60}],"chrome_only":true,"send_screen":"thumb","send_apps":true}
        """#
        let answer = try JSONDecoder().decode(LiveAnswer.self, from: Data(json.utf8))
        XCTAssertEqual(answer.lock, .init(message: nil, seconds: 7200))
        XCTAssertEqual(answer.blockedApps, [.init(id: "com.example.game", name: "Game", seconds: 60)])
        XCTAssertEqual(answer.sendScreen, .thumb)
        XCTAssertTrue(answer.sendApps)
        XCTAssertTrue(answer.chromeOnly)

        let quiet = #"{"rev":"abc","lock":null,"blocked_apps":[],"chrome_only":false,"send_screen":null,"send_apps":false}"#
        XCTAssertNil(try JSONDecoder().decode(LiveAnswer.self, from: Data(quiet.utf8)).lock)
    }

    func testScreenIsSentAsTheServerExpects() throws {
        let reply = LiveReply(serialNumber: "S", screen: .init(jpeg: Data([1, 2, 3]), size: .full))
        let sent = try JSONSerialization.jsonObject(with: JSONEncoder().encode(reply)) as? [String: Any]
        XCTAssertEqual(sent?["screen"] as? [String: String], ["data_url": "data:image/jpeg;base64,AQID", "size": "full"])
        XCTAssertNil(sent?["apps"])
    }

    func testLockEndsByItself() {
        let lock = ScreenLock(.init(message: "Eyes up", seconds: 60), now: now)
        XCTAssertTrue(lock.applies(administrator: false, settings: settings(), now: now))
        XCTAssertFalse(lock.applies(administrator: false, settings: settings(), now: now.addingTimeInterval(60)))
    }

    func testAdministratorsAreNotLockedOut() {
        let lock = ScreenLock(message: nil, until: now.addingTimeInterval(60))
        XCTAssertFalse(lock.applies(administrator: true, settings: settings(), now: now))
        XCTAssertFalse(lock.applies(administrator: nil, settings: settings(), now: now), "not checked yet")
        XCTAssertTrue(lock.applies(administrator: true, settings: settings(administrators: true), now: now))
    }

    func testLockCoversTheScreenExceptDuringAnExam() {
        func state(exam: Bool = false, paused: Date? = nil, opened: Bool = false) -> GateState {
            GatePolicy.state(for: GateInputs(step: .screenRecording, locked: true, pausedUntil: paused, examRunning: exam,
                                             settingsOpened: opened, frontmostBundleID: "com.apple.systempreferences", now: now))
        }
        XCTAssertEqual(state(), .covering)
        XCTAssertEqual(state(opened: true), .covering, "setup waits until the teacher unlocks")
        XCTAssertEqual(state(exam: true), .hidden)
        XCTAssertEqual(state(paused: now.addingTimeInterval(1)), .covering, "pausing setup doesn't stop a teacher")
        XCTAssertEqual(GatePolicy.state(for: GateInputs(step: nil, locked: true, now: now)), .covering)
    }

    func testTeacherOverrideEndsOnlyTheLockThatShows() {
        let lock = ScreenLock(.init(message: nil, seconds: 7200), now: now)
        let sentAgain = ScreenLock(.init(message: nil, seconds: 6901), now: now.addingTimeInterval(300))
        let lockedAnew = ScreenLock(.init(message: nil, seconds: 7200), now: now.addingTimeInterval(300))
        XCTAssertTrue(sentAgain.isSame(as: lock))
        XCTAssertFalse(lockedAnew.isSame(as: lock))
        XCTAssertFalse(ScreenLock(message: "Eyes up", until: lock.until).isSame(as: lock))
    }

    func testGuessingTheCodeTakesLonger() {
        var tries = CodeTries()
        for _ in 1..<CodeTries.allowed { tries.add(correct: false, now: now) }
        XCTAssertFalse(tries.mustWait(now: now))
        tries.add(correct: false, now: now)
        XCTAssertTrue(tries.mustWait(now: now.addingTimeInterval(59)))
        XCTAssertFalse(tries.mustWait(now: now.addingTimeInterval(60)))
        for _ in 1..<CodeTries.allowed { tries.add(correct: false, now: now.addingTimeInterval(61)) }
        tries.add(correct: true, now: now.addingTimeInterval(61))
        tries.add(correct: false, now: now.addingTimeInterval(61))
        XCTAssertFalse(tries.mustWait(now: now.addingTimeInterval(61)), "the right code starts over")
    }
}
