import XCTest
@testable import ClassGuardCore

private final class FakeSystem: UpdateSystem {
    var installedVersion: AppVersion? = AppVersion("0.3.0")
    var offered: Result<AppVersion?, Error> = .success(AppVersion("0.4.0"))
    var request: String?
    var download: Result<URL, Error> = .success(URL(fileURLWithPath: "/package"))
    var hasBackup = false
    var healthy = true
    var backUpFails = false, installFails = false, restoreFails = false
    var steps: [String] = []

    private struct Broken: Error {}

    func offer() async throws -> UpdateOffer? { try offered.get().map { UpdateOffer(version: $0, request: request) } }
    func downloadPackage(_ version: AppVersion) async throws -> URL { steps.append("download"); return try download.get() }
    func backUp() throws { steps.append("backUp"); if backUpFails { throw Broken() } }
    func install(_ package: URL) throws { steps.append("install"); if installFails { throw Broken() } }
    func isHealthy(_ version: AppVersion?) -> Bool { healthy }
    func restoreBackup() throws { steps.append("restore"); if restoreFails { throw Broken() } }
    func discardBackup() { steps.append("discard") }
}

final class UpdaterTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_000_000)
    private let system = FakeSystem()

    private func run(previous: UpdateStatus? = nil, after: TimeInterval = 0) async -> UpdateStatus {
        await Updater.run(system, previous: previous, now: now.addingTimeInterval(after))
    }

    func testInstallsANewerVersion() async {
        let status = await run()
        XCTAssertEqual(status, UpdateStatus())
        XCTAssertEqual(system.steps, ["download", "backUp", "install", "discard"])
    }

    func testInstallsWhenTheAppIsMissing() async {
        system.installedVersion = nil
        _ = await run()
        XCTAssertTrue(system.steps.contains("install"))
    }

    func testDoesNothingForTheSameOrAnOlderVersion() async {
        for version in ["0.3.0", "0.2.9"] {
            system.offered = .success(AppVersion(version))
            _ = await run()
        }
        XCTAssertEqual(system.steps, [])
    }

    func testDoesNothingWhenSwitchedOffOrOffline() async {
        system.offered = .success(nil)
        _ = await run()
        system.offered = .failure(URLError(.notConnectedToInternet))
        let status = await run()
        XCTAssertEqual(status, UpdateStatus())
        XCTAssertEqual(system.steps, [])
    }

    func testARefusedPackageIsNeverInstalled() async {
        system.download = .failure(UpdateFailure("refused"))
        let status = await run()
        XCTAssertEqual(status, UpdateStatus(failedVersion: "0.4.0", failedAt: now, error: "refused"))
        XCTAssertEqual(system.steps, ["download"])
    }

    func testALostConnectionIsTriedAgainNextTime() async {
        system.download = .failure(URLError(.networkConnectionLost))
        let status = await run()
        XCTAssertEqual(status, UpdateStatus())
        XCTAssertEqual(system.steps, ["download"])
    }

    func testNothingIsInstalledWithoutABackup() async {
        system.backUpFails = true
        let status = await run()
        XCTAssertNotNil(status.error)
        XCTAssertFalse(system.steps.contains("install"))
    }

    func testPutsTheOldVersionBackWhenTheNewOneDoesNotStart() async {
        system.healthy = false
        let status = await run()
        XCTAssertEqual(status.failedVersion, "0.4.0")
        XCTAssertEqual(system.steps, ["download", "backUp", "install", "restore", "discard"])
    }

    func testPutsTheOldVersionBackWhenInstallingFails() async {
        system.installFails = true
        system.healthy = false
        let status = await run()
        XCTAssertEqual(status.error, "Version 0.4.0 could not be installed. The earlier version is back in place.")
        XCTAssertTrue(system.steps.contains("restore"))
    }

    func testKeepsTheBackupWhenRestoringFails() async {
        system.healthy = false
        system.restoreFails = true
        _ = await run()
        XCTAssertFalse(system.steps.contains("discard"))
    }

    func testWaitsADayBeforeTryingAFailedVersionAgain() async {
        let failure = UpdateStatus(failedVersion: "0.4.0", failedAt: now, error: "failed")
        let status = await run(previous: failure, after: 3600)
        XCTAssertEqual(status, failure)
        XCTAssertEqual(system.steps, [])
        _ = await run(previous: failure, after: 25 * 3600)
        XCTAssertTrue(system.steps.contains("install"))
    }

    func testANewerReleaseIsTriedRightAwayAfterAFailure() async {
        system.offered = .success(AppVersion("0.4.1"))
        _ = await run(previous: UpdateStatus(failedVersion: "0.4.0", failedAt: now, error: "failed"), after: 60)
        XCTAssertTrue(system.steps.contains("install"))
    }

    func testLooksOnceAnHourUnlessAsked() async {
        func run(_ previous: UpdateStatus, after: TimeInterval) async -> UpdateStatus {
            await Updater.run(system, previous: previous, now: now.addingTimeInterval(after), onlyIfDue: true)
        }
        var last = UpdateStatus()
        last.checkedAt = now
        let early = await run(last, after: 60)
        XCTAssertEqual(early, last)
        XCTAssertEqual(system.steps, [])

        system.request = "1"
        let asked = await run(last, after: 120)
        XCTAssertEqual(asked.request, "1")
        XCTAssertEqual(asked.checkedAt, now.addingTimeInterval(120))
        XCTAssertEqual(system.steps, ["download", "backUp", "install", "discard"])

        system.steps = []
        _ = await run(asked, after: 180)
        XCTAssertEqual(system.steps, [], "one request counts once")
        system.request = nil
        _ = await run(last, after: 3600)
        XCTAssertTrue(system.steps.contains("install"))
    }

    func testAskingAgainRetriesAFailedVersion() async {
        var failure = UpdateStatus(failedVersion: "0.4.0", failedAt: now, error: "failed")
        failure.request = "1"
        system.request = "1"
        _ = await run(previous: failure, after: 60)
        XCTAssertEqual(system.steps, [])
        system.request = "2"
        system.download = .failure(URLError(.networkConnectionLost))
        let lost = await run(previous: failure, after: 60)
        XCTAssertEqual(lost.request, "1", "so the next run tries again")
        system.download = .success(URL(fileURLWithPath: "/package"))
        let done = await run(previous: failure, after: 120)
        XCTAssertNil(done.error)
        XCTAssertEqual(done.request, "2")
    }

    func testFindsTheAppsProcess() {
        XCTAssertEqual(LaunchdJob.pid(in: "gui/501/x = {\n\tstate = running\n\n\tpid = 812\n\tlast exit code = 0\n}"), 812)
        XCTAssertNil(LaunchdJob.pid(in: "gui/501/x = {\n\tstate = not running\n}"))
    }

    func testFinishesAnInterruptedUpdate() async {
        system.hasBackup = true
        system.healthy = false
        system.offered = .success(nil)
        _ = await run()
        XCTAssertEqual(system.steps, ["restore", "discard"])
    }
}

final class AppVersionTests: XCTestCase {
    func testComparesNumbers() throws {
        XCTAssertLessThan(try XCTUnwrap(AppVersion("0.9.0")), try XCTUnwrap(AppVersion("0.10.0")))
        XCTAssertEqual(AppVersion("0.3"), AppVersion("0.3.0"))
    }

    func testRefusesAnythingElse() {
        for text in ["", "1.", "1.0-beta", "-1", "1.2.3.4.5", "../1", "99999999999999999999"] { XCTAssertNil(AppVersion(text), text) }
    }
}

final class PackageCheckTests: XCTestCase {
    private func output(status: String = "signed by a developer certificate issued by Apple for distribution",
                        signer: String = "Developer ID Installer: Example School (TEAM123456)") -> String {
        """
        Package "ClassGuard.pkg":
           Status: \(status)
           Signed with a trusted timestamp on: 2026-12-23 22:25:06 +0000
           Certificate Chain:
            1. \(signer)
               Expires: 2027-02-01 22:12:15 +0000
            2. Developer ID Certification Authority
        """
    }

    private func isSigned(_ text: String, exitCode: Int32 = 0) -> Bool {
        PackageCheck.isSigned(byTeam: "TEAM123456", pkgutilOutput: text, exitCode: exitCode)
    }

    func testAcceptsTheExpectedDeveloper() { XCTAssertTrue(isSigned(output())) }

    func testRefusesEverythingElse() {
        XCTAssertFalse(isSigned(output(), exitCode: 1))
        XCTAssertFalse(isSigned(output(status: "no signature")))
        XCTAssertFalse(isSigned(output(status: "signed by untrusted certificate")))
        XCTAssertFalse(isSigned(output(status: "signed by a certificate that has since expired")))
        XCTAssertFalse(isSigned(output(signer: "Developer ID Installer: Someone Else (OTHER12345)")))
        XCTAssertFalse(isSigned(output(signer: "Developer ID Installer: Fake (TEAM123456) (OTHER12345)")))
        XCTAssertFalse(isSigned(output(signer: "Apple Development: Example School (TEAM123456)")))
        XCTAssertFalse(isSigned(""))
    }

    func testReadsTheVersionInsideThePackage() {
        func version(_ xml: String) -> AppVersion? { PackageCheck.version(fromPackageInfo: Data(xml.utf8)) }
        XCTAssertEqual(version(#"<pkg-info identifier="org.classguard.mac.pkg" version="0.3.0"/>"#), AppVersion("0.3.0"))
        XCTAssertNil(version(#"<pkg-info identifier="com.example.other" version="0.3.0"/>"#))
        XCTAssertNil(version("not xml"))
    }
}
