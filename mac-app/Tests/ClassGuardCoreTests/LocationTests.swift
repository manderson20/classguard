import XCTest
@testable import ClassGuardCore

final class LocationTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_000_000)
    private func after(_ seconds: TimeInterval) -> Date { now.addingTimeInterval(seconds) }

    private func step(screen: Bool?, location: LocationStatus?, gateScreen: Bool = true, gateLocation: Bool = true,
                      administrator: Bool? = false, gateAdministrators: Bool = false) -> SetupStep? {
        SetupStep.next(settings: GateSettings(gateEnabled: gateScreen, organizationName: "School", unlockCodeHash: nil,
                                              gateLocation: gateLocation, gateAdministrators: gateAdministrators),
                       administrator: administrator, screenRecording: screen, location: location)
    }

    func testSetupAsksForOneThingAtATime() {
        XCTAssertEqual(step(screen: false, location: .notAsked), .screenRecording)
        XCTAssertEqual(step(screen: true, location: .notAsked), .askLocation)
        XCTAssertEqual(step(screen: true, location: .denied), .turnOnLocation)
        XCTAssertNil(step(screen: true, location: .granted))
        XCTAssertNil(step(screen: true, location: .denied, gateLocation: false))
        XCTAssertEqual(step(screen: false, location: .denied, gateScreen: false), .turnOnLocation)
    }

    func testChecklistKeepsWhatIsAlreadyOn() {
        let settings = GateSettings(gateEnabled: true, organizationName: "School", unlockCodeHash: nil, gateLocation: true)
        func list(_ screen: Bool?, _ location: LocationStatus?, filter: Bool? = nil) -> [SetupItem] {
            SetupItem.list(settings: settings, screenRecording: screen, location: location, siteFilter: filter)
        }
        XCTAssertEqual(list(false, .notAsked), [SetupItem(.screenRecording, missing: .screenRecording), SetupItem(.location, missing: .askLocation)])
        XCTAssertEqual(list(true, .denied), [SetupItem(.screenRecording, missing: nil), SetupItem(.location, missing: .turnOnLocation)])
        XCTAssertEqual(list(true, .servicesOff), [SetupItem(.screenRecording, missing: nil)])
        XCTAssertEqual(list(nil, nil), [], "nothing is shown as on before it was checked")
        XCTAssertTrue(list(true, .granted, filter: true).allSatisfy(\.isOn))
        XCTAssertEqual(list(true, .granted, filter: false).last, SetupItem(.siteFilter, missing: .allowFilter))
    }

    func testNeverLocksAMacOverSomethingUnknownOrOutOfReach() {
        XCTAssertNil(step(screen: nil, location: nil))
        XCTAssertNil(step(screen: true, location: .servicesOff))
    }

    func testNeverLocksAnAdministratorOutUnlessTheServerSaysSo() {
        XCTAssertNil(step(screen: false, location: .denied, administrator: true))
        XCTAssertNil(step(screen: true, location: .denied, administrator: true))
        XCTAssertEqual(step(screen: false, location: .denied, administrator: true, gateAdministrators: true), .screenRecording)
        XCTAssertEqual(step(screen: false, location: .denied, administrator: false), .screenRecording)
        XCTAssertNil(step(screen: false, location: .denied, administrator: nil), "not checked yet")
    }

    func testAdministratorSettingComesFromTheServerOnly() throws {
        func gates(_ extra: String) throws -> Bool {
            let json = #"{"gate_enabled":true,"organization_name":"S""# + extra + "}"
            let server = try JSONDecoder().decode(ServerSettings.self, from: Data(json.utf8))
            return GateSettings.resolve(server: server, profile: server.asProfile, waiting: false).gateAdministrators
        }
        XCTAssertFalse(try gates(""))
        XCTAssertTrue(try gates(#","gate_administrators":true"#))
    }

    func testMeasuresNothingUnlessAsked() {
        var schedule = LocationSchedule()
        XCTAssertFalse(schedule.update(every: nil, authorized: true, now: now))
        XCTAssertFalse(schedule.measured(latitude: 1, longitude: 2, accuracy: 10, takenAt: now, now: now))
        XCTAssertNil(schedule.report(now: now))
        XCTAssertFalse(schedule.update(every: 300, authorized: false, now: now))
    }

    func testMeasuresOnScheduleAndRetries() {
        var schedule = LocationSchedule()
        XCTAssertTrue(schedule.update(every: 300, authorized: true, now: now))
        XCTAssertFalse(schedule.update(every: 300, authorized: true, now: after(60)), "still measuring")
        schedule.failed()
        XCTAssertTrue(schedule.update(every: 300, authorized: true, now: after(60)))
        XCTAssertTrue(schedule.measured(latitude: 1, longitude: 2, accuracy: 10, takenAt: after(61), now: after(62)))
        XCTAssertFalse(schedule.update(every: 300, authorized: true, now: after(120)))
        XCTAssertTrue(schedule.update(every: 300, authorized: true, now: after(362)))
        XCTAssertTrue(schedule.update(every: 300, authorized: true, now: after(482)), "macOS never answered")
    }

    func testKeepsALocationUntilTheServerHasIt() {
        var schedule = LocationSchedule()
        _ = schedule.update(every: 300, authorized: true, now: now)
        _ = schedule.measured(latitude: 1, longitude: 2, accuracy: 10, takenAt: now, now: after(5))
        schedule.sent(reportedAt: after(4))
        XCTAssertEqual(schedule.report(now: after(30)), LocationReport(latitude: 1, longitude: 2, accuracy: 10, age: 30))
        schedule.sent(reportedAt: after(5))
        XCTAssertNil(schedule.report(now: after(30)))
    }

    func testForgetsWhenTheServerStopsAsking() {
        var schedule = LocationSchedule()
        _ = schedule.update(every: 300, authorized: true, now: now)
        _ = schedule.measured(latitude: 1, longitude: 2, accuracy: 10, takenAt: now, now: now)
        XCTAssertFalse(schedule.update(every: nil, authorized: true, now: after(60)))
        XCTAssertNil(schedule.report(now: after(60)))
    }

    func testIgnoresAGuess() {
        var schedule = LocationSchedule()
        _ = schedule.update(every: 300, authorized: true, now: now)
        XCTAssertFalse(schedule.measured(latitude: 1, longitude: 2, accuracy: 200_000, takenAt: now, now: now))
        XCTAssertFalse(schedule.measured(latitude: 1, longitude: 2, accuracy: -1, takenAt: now, now: now))
    }

    // backend/src/services/macLocation.js reads these names.
    func testCheckInMatchesTheServer() throws {
        let checkIn = CheckIn(serialNumber: "C02", computerName: nil, consoleUser: "sam", osVersion: "15.0.0", appVersion: nil,
                              screenRecording: nil, hasProfile: false, updateError: nil, locationStatus: .servicesOff,
                              location: LocationReport(latitude: 1.5, longitude: 2.5, accuracy: 10, age: 3))
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(checkIn)) as? [String: Any])
        XCTAssertEqual(json["location_status"] as? String, "services_off")
        XCTAssertEqual(json["location"] as? [String: Double], ["latitude": 1.5, "longitude": 2.5, "accuracy": 10, "age": 3])

        let answer = #"{"gate_enabled":true,"organization_name":"S","unlock_code_hash":null,"gate_location":true,"location_every":300,"is_lost":true}"#
        let settings = try JSONDecoder().decode(ServerSettings.self, from: Data(answer.utf8))
        XCTAssertEqual(settings.locationEvery, 300)
        XCTAssertEqual(settings.isLost, true)
        XCTAssertTrue(GateSettings.resolve(server: settings, profile: settings.asProfile, waiting: false).gateLocation)
    }
}

private extension ServerSettings {
    var asProfile: GateSettings { GateSettings(gateEnabled: false, organizationName: "", unlockCodeHash: nil) }
}
