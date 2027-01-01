import AppKit
import ClassGuardCore
import ScreenCaptureKit

/// One picture of the screen, for a teacher who is looking at it right now. It
/// is never saved on this Mac or on the server.
enum ScreenCapture {
    enum Failure: Error { case noDisplay, encoding }

    static func picture(_ size: LiveAnswer.ScreenSize) async throws -> Data {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        var displays = content.displays.sorted { $0.frame.minX < $1.frame.minX }
        // The small picture shows the display with the menu bar only.
        if size == .thumb, let main = displays.first(where: { $0.displayID == CGMainDisplayID() }) { displays = [main] }
        guard !displays.isEmpty else { throw Failure.noDisplay }

        let widest = size == .thumb ? 480.0 : (displays.count > 1 ? 1200 : 1600)
        var images: [CGImage] = []
        for display in displays {
            let configuration = SCStreamConfiguration()
            let scale = min(1, widest / Double(max(display.width, 1)))
            configuration.width = Int(Double(display.width) * scale)
            configuration.height = Int(Double(display.height) * scale)
            images.append(try await SCScreenshotManager.captureImage(
                contentFilter: SCContentFilter(display: display, excludingWindows: []), configuration: configuration))
        }
        guard let image = sideBySide(images),
              let jpeg = NSBitmapImageRep(cgImage: image)
                .representation(using: .jpeg, properties: [.compressionFactor: 0.55]) else { throw Failure.encoding }
        return jpeg
    }

    private static func sideBySide(_ images: [CGImage]) -> CGImage? {
        guard images.count > 1 else { return images.first }
        let width = images.map(\.width).reduce(0, +)
        let height = images.map(\.height).max() ?? 0
        guard let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
        var x = 0
        for image in images {
            context.draw(image, in: CGRect(x: x, y: height - image.height, width: image.width, height: image.height))
            x += image.width
        }
        return context.makeImage()
    }
}
