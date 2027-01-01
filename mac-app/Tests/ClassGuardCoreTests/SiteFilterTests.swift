import XCTest
@testable import ClassGuardCore

final class SiteFilterTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_000_000)

    // The first bytes a real program (OpenSSL) sent to www.example.com, and to
    // an address without giving a name.
    private let named = Data(base64Encoded: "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")!
    private let unnamed = Data(base64Encoded: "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")!

    func testFindsTheNameInAnEncryptedConnection() {
        XCTAssertEqual(SiteName.inFirstBytes(named), .found("www.example.com"))
        XCTAssertEqual(SiteName.inFirstBytes(unnamed), .none)
        // It can arrive in any number of pieces.
        for count in 0..<named.count { XCTAssertEqual(SiteName.inFirstBytes(named.prefix(count)), .needsMore, "\(count) bytes") }
        XCTAssertEqual(SiteName.inFirstBytes(named + Data([1, 2, 3])), .found("www.example.com"))
        // Data that doesn't start at index 0 is common.
        XCTAssertEqual(SiteName.inFirstBytes((Data([9, 9]) + named).dropFirst(2)), .found("www.example.com"))
    }

    func testFindsTheNameAcrossRecords() {
        let message = named.dropFirst(5)
        var split = Data()
        for part in [message.prefix(40), message.dropFirst(40)] {
            split += [0x16, 3, 1, UInt8(part.count >> 8), UInt8(part.count & 0xFF)] + part
        }
        XCTAssertEqual(SiteName.inFirstBytes(split), .found("www.example.com"))
    }

    func testNeverCrashesOnDamagedData() {
        var generator = SystemRandomNumberGenerator()
        for _ in 0..<3000 {
            var data = named
            for _ in 0..<Int.random(in: 1...8, using: &generator) {
                data[Int.random(in: 0..<data.count, using: &generator)] = .random(in: 0...255, using: &generator)
            }
            _ = SiteName.inFirstBytes(data)
        }
        XCTAssertEqual(SiteName.inFirstBytes(Data([0x16, 3, 1, 0xFF, 0xFF]) + Data(count: SiteName.mostBytes)), .none)
    }

    func testFindsTheNameInPlainHTTP() {
        func name(_ text: String) -> SiteName { SiteName.inFirstBytes(Data(text.utf8)) }
        XCTAssertEqual(name("GET / HTTP/1.1\r\nhost: Example.com:80\r\n\r\n"), .found("example.com"))
        XCTAssertEqual(name("GET / HTTP/1.1\r\nHost: exam"), .needsMore)
        XCTAssertEqual(name("GE"), .needsMore)
        XCTAssertEqual(name("GET / HTTP/1.0\r\n\r\n"), .none)
        XCTAssertEqual(name("GET / HTTP/1.1\r\nHost: 10.0.0.1\r\n\r\n"), .none)
        XCTAssertEqual(name("SSH-2.0-OpenSSH_9.8\r\n"), .none)
    }

    func testNames() {
        XCTAssertEqual(SiteName.host("WWW.Example.com."), .found("www.example.com"))
        for text in ["", "localhost", "192.0.2.1", "::1", "2001:db8::1", "[2001:db8::1]:443", "a b.com", "a..com"] {
            XCTAssertEqual(SiteName.host(text), .none, text)
        }
    }

    func testQUIC() {
        XCTAssertTrue(SiteName.startsQUIC(Data([0xC3, 0, 0, 0, 1])))
        XCTAssertFalse(SiteName.startsQUIC(Data([0x00, 1])), "a video call")
        XCTAssertFalse(SiteName.startsQUIC(Data()))
    }

    func testLocalAddresses() {
        for text in ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.1.1", "::1", "fe80::1%en0", "fd00::1", "::ffff:10.0.0.1"] {
            XCTAssertTrue(NetworkAddress.isLocal(text), text)
        }
        for text in ["8.8.8.8", "172.32.0.1", "2001:db8::1", "::ffff:8.8.8.8", "example.com", ""] {
            XCTAssertFalse(NetworkAddress.isLocal(text), text)
        }
    }

    private func answer(_ json: String) throws -> SiteAnswer { try JSONDecoder().decode(SiteAnswer.self, from: Data(json.utf8)) }

    func testRemembersAnswers() throws {
        var answers = SiteAnswers()
        func decide(_ host: String, app: String? = "a", administrator: Bool? = false, after: TimeInterval = 0) -> SiteAnswers.Decision {
            answers.decide(host: host, app: app, administrator: administrator, now: now.addingTimeInterval(after))
        }
        XCTAssertEqual(decide("bad.test"), .allow, "nothing is filtered before the server said so")
        answers.received(try answer(#"{"on":true,"administrators":false,"rev":"1"}"#), now: now)
        XCTAssertEqual(decide("bad.test"), .ask)
        answers.received(try answer(#"{"on":true,"administrators":false,"rev":"1","blocked":true,"seconds":60}"#), host: "bad.test", app: "a", now: now)
        XCTAssertEqual(decide("bad.test"), .block)
        XCTAssertEqual(decide("bad.test", app: "b"), .ask, "another app can get another answer")
        XCTAssertEqual(decide("bad.test", administrator: nil), .ask)
        XCTAssertEqual(decide("bad.test", administrator: true), .allow)
        XCTAssertEqual(decide("bad.test", after: 60), .ask)

        answers.failed(now: now)
        XCTAssertEqual(decide("other.test"), .allow, "no waiting while the server is away")
        XCTAssertEqual(decide("other.test", after: SiteAnswers.pauseAfterFailure), .ask)

        answers.received(try answer(#"{"on":true,"administrators":true,"rev":"2"}"#), now: now)
        XCTAssertEqual(decide("bad.test"), .ask, "new rules, so ask again")
        XCTAssertEqual(decide("bad.test", administrator: true), .ask)
        answers.received(try answer(#"{"on":false}"#), now: now)
        XCTAssertEqual(decide("bad.test"), .allow)
    }

    func testQuestionMatchesTheServer() throws {
        let sent = try JSONSerialization.jsonObject(with: JSONEncoder().encode(SiteQuestion(serialNumber: "S", host: "a.test", app: "b"))) as? [String: String]
        XCTAssertEqual(sent, ["serial_number": "S", "host": "a.test", "app": "b"])
    }
}
