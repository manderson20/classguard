import CoreGraphics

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
