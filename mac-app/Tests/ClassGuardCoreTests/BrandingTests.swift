import XCTest
@testable import ClassGuardCore

final class BrandingTests: XCTestCase {
    private func logo(_ value: String) throws -> Data? {
        try JSONDecoder().decode(Branding.self, from: JSONEncoder().encode(["logo": value])).logoData
    }

    func testOnlyReadsPicturesThatAreInTheAnswer() throws {
        XCTAssertEqual(try logo("data:image/png;base64,QUJD"), Data("ABC".utf8))
        XCTAssertEqual(try logo("data:image/svg+xml;base64,QUJD"), Data("ABC".utf8))
        for other in ["", "https://example.org/logo.png", "data:text/html;base64,QUJD", "data:image/png,ABC",
                      "data:image/png;base64,***", "data:image/png;base64," + String(repeating: "A", count: 1_000_000)] {
            XCTAssertNil(try logo(other), String(other.prefix(40)))
        }
        XCTAssertNil(try JSONDecoder().decode(Branding.self, from: Data(#"{"version":null}"#.utf8)).logoData)
    }

    func testTheStepsStayBesideSystemSettings() {
        let screen = CGRect(x: 0, y: 0, width: 1440, height: 870), card = CGSize(width: 340, height: 300)
        func place(_ settings: CGRect?) -> CGRect {
            CGRect(origin: GuidePlacement.origin(card: card, settings: settings, screen: screen), size: card)
        }
        for settings in [CGRect(x: 100, y: 100, width: 715, height: 600), CGRect(x: 700, y: 200, width: 715, height: 650),
                         CGRect(x: 380, y: 700, width: 715, height: 600), CGRect(x: 20, y: -500, width: 715, height: 600)] {
            let card = place(settings)
            XCTAssertTrue(screen.contains(card), "\(card)")
            XCTAssertFalse(card.intersects(settings), "\(card)")
        }
        XCTAssertEqual(place(nil).maxX, 1424)
        XCTAssertTrue(screen.contains(place(CGRect(x: 200, y: 50, width: 1100, height: 800))))
        XCTAssertEqual(place(CGRect(x: 2000, y: 50, width: 700, height: 600)), place(nil), "on another display")
    }
}
