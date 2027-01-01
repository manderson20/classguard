import XCTest
@testable import ClassGuardCore

final class GuidePlacementTests: XCTestCase {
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
