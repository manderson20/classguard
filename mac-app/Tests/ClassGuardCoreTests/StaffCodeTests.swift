import XCTest
@testable import ClassGuardCore

final class StaffCodeTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    // backend/test/staffCodes.test.js checks the same values.
    private let slowHash = "64d07d9b9efc21364fa94d20804b03405ad96e1cda25aff921b7a3e674abf5c8"
    private let fingerprint = "f38f56a6e2fb2b906b285363980e7bdac0ff3ca3896cec6b8fd53250c1108dd1"
    private let proof = "1967221a5919fb0d72522ef5cc56ccec5f81b30595da52a0f6fd2861a7887b0c"

    func testMatchesTheServer() throws {
        XCTAssertEqual(StaffCode.hash("K7M-9XQ-4TO", salt: "salt", rounds: 600_000), slowHash)
        XCTAssertEqual(StaffCode.fingerprint(slowHash, serialNumber: "SERIAL1"), fingerprint)
        let id = try XCTUnwrap(UUID(uuidString: "11111111-2222-3333-4444-555555555555"))
        let report = OverrideReport(serialNumber: "SERIAL1", screen: .lock, hash: slowHash, id: id, now: now)
        XCTAssertEqual(report.proof, proof)
        let sent = try JSONSerialization.jsonObject(with: JSONEncoder().encode(report)) as? [String: Any]
        XCTAssertEqual(sent?["used_at"] as? Int, 1_800_000_000)
        XCTAssertEqual(sent?["id"] as? String, "11111111-2222-3333-4444-555555555555")
    }

    func testACodeWorksOnlyWhereTheServerSays() {
        let codes = StaffCodes(salt: "salt", rounds: 600_000, lock: [fingerprint], setup: [])
        XCTAssertEqual(codes.match(" k7m 9xq 4t0", for: .lock, serialNumber: "SERIAL1"), slowHash)
        XCTAssertNil(codes.match("k7m9xq4t0", for: .setup, serialNumber: "SERIAL1"))
        XCTAssertNil(codes.match("k7m9xq4t0", for: .lock, serialNumber: "SERIAL2"))
        XCTAssertNil(codes.match("", for: .lock, serialNumber: "SERIAL1"))
        XCTAssertFalse(OverrideReport(serialNumber: "S", screen: .setup, hash: nil).ok)
    }

    func testGuessingTakesLonger() {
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
