import XCTest
@testable import ClassGuardCore

final class LiveTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_000_000)

    private func settings(administrators: Bool = false) -> GateSettings {
        GateSettings(gateEnabled: false, organizationName: "School", gateAdministrators: administrators)
    }

    func testReadsTheServersAnswer() throws {
        let json = #"""
        {"rev":"abc","lock":{"id":"1.5","by":"Terry Teacher","message":null,"seconds":7200},
         "blocked_apps":[{"id":"com.example.game","name":"Game","seconds":60}],"chrome_only":true,
         "test":{"id":"t","seconds":600,"allowed_apps":["com.apple.Calculator"]},"send_screen":"thumb","send_apps":true}
        """#
        let answer = try JSONDecoder().decode(LiveAnswer.self, from: Data(json.utf8))
        XCTAssertEqual(answer.lock, .init(id: "1.5", by: "Terry Teacher", message: nil, seconds: 7200))
        XCTAssertEqual(answer.blockedApps, [.init(id: "com.example.game", name: "Game", seconds: 60)])
        XCTAssertEqual(answer.sendScreen, .thumb)
        XCTAssertTrue(answer.sendApps)
        XCTAssertTrue(answer.chromeOnly)
        XCTAssertEqual(answer.test, .init(id: "t", seconds: 600, allowedApps: ["com.apple.Calculator"]))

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
        let lock = ScreenLock(.init(id: "1", message: "Eyes up", seconds: 60), now: now)
        XCTAssertTrue(lock.applies(administrator: false, settings: settings(), now: now))
        XCTAssertFalse(lock.applies(administrator: false, settings: settings(), now: now.addingTimeInterval(60)))
    }

    func testAdministratorsAreNotLockedOut() {
        let lock = ScreenLock(id: "1", until: now.addingTimeInterval(60))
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
        let lock = ScreenLock(.init(id: "1", seconds: 7200), now: now)
        let sentAgain = ScreenLock(.init(id: "1", seconds: 6901), now: now.addingTimeInterval(300))
        let lockedAnew = ScreenLock(.init(id: "2", seconds: 7199), now: now.addingTimeInterval(1))
        XCTAssertTrue(sentAgain.isSame(as: lock))
        XCTAssertFalse(lockedAnew.isSame(as: lock))
    }

    func testOnlyChromeAndAllowedAppsStayDuringALockdownTest() {
        var test = LockdownTest(.init(id: "1", seconds: 600, allowedApps: ["com.apple.Calculator"]), now: now)
        func closes(_ id: String?, signedAs: String? = nil, path: String? = nil) -> Bool { test.closes(id, signedAs: signedAs, path: path) }
        XCTAssertTrue(closes("com.apple.Notes", path: "/System/Applications/Notes.app"))
        XCTAssertTrue(closes("com.google.Chrome.app.abc"), "a website saved as an app")
        XCTAssertTrue(closes(nil))
        XCTAssertFalse(closes("com.google.Chrome", signedAs: "com.google.Chrome"))
        XCTAssertFalse(closes("com.google.Chrome"), "its signature can't be read while it updates")
        XCTAssertTrue(closes("com.google.Chrome", signedAs: "com.example.notes"))
        XCTAssertFalse(closes("com.apple.calculator"))
        XCTAssertFalse(closes("com.apple.VoiceOver"))
        XCTAssertFalse(closes("org.classguard.mac"))
        XCTAssertFalse(closes("com.apple.SomeSystemPart", path: "/System/Library/CoreServices/SomePart.app"))
        XCTAssertTrue(closes("com.apple.ScreenSharing", path: "/System/Library/CoreServices/Applications/Screen Sharing.app"))
        XCTAssertTrue(test.hides(toolNamed: "com.example.overlay", path: "/Applications/Overlay.app"))
        XCTAssertFalse(test.hides(toolNamed: "com.apple.Spotlight", path: nil))

        XCTAssertFalse(test.hasWarned(now: now.addingTimeInterval(9)))
        XCTAssertTrue(test.hasWarned(now: now.addingTimeInterval(10)))
        test.update(.init(id: "1", seconds: 600, allowedApps: []), now: now.addingTimeInterval(300))
        XCTAssertTrue(closes("com.apple.calculator"))
        XCTAssertTrue(test.hasWarned(now: now.addingTimeInterval(301)), "a change doesn't warn again")
        XCTAssertTrue(test.isOn(now: now.addingTimeInterval(899)))
        XCTAssertFalse(test.isOn(now: now.addingTimeInterval(900)))
    }
}
