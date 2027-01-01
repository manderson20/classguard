import CoreGraphics
import Foundation

/// The school's own logo, as set under Settings > Branding on the server.
public struct Branding: Decodable {
    public var logo: String?

    /// The picture in a "data:image/png;base64,…" address. Any other kind of
    /// address is ignored, so a Mac never loads a picture from somewhere else.
    public var logoData: Data? {
        guard let logo, logo.utf8.count < 1_000_000, logo.hasPrefix("data:image/"),
              let marker = logo.range(of: ";base64,") else { return nil }
        return Data(base64Encoded: String(logo[marker.upperBound...]))
    }
}

public enum GuidePlacement {
    /// Where the card with the steps goes: beside System Settings, on the side
    /// with the most room. In the corner when there's no room or Settings isn't
    /// open yet. Measured from the bottom left, like NSWindow.
    public static func origin(card: CGSize, settings: CGRect?, screen: CGRect, gap: CGFloat = 16) -> CGPoint {
        let corner = CGPoint(x: screen.maxX - card.width - gap, y: screen.minY + gap)
        guard let settings, settings.intersects(screen) else { return corner }
        let right = screen.maxX - settings.maxX, left = settings.minX - screen.minX
        guard max(left, right) >= card.width + 2 * gap else { return corner }
        let x = right >= left ? settings.maxX + gap : settings.minX - gap - card.width
        let y = min(max(settings.maxY - card.height, screen.minY + gap), screen.maxY - gap - card.height)
        return CGPoint(x: x, y: y)
    }
}
