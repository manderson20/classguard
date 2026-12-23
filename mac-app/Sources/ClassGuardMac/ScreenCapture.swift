import AppKit
import ScreenCaptureKit

/// Test capture of every display. Files stay on this Mac: the test build has
/// no network code.
enum ScreenCapture {
    static var folder: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/ClassGuard/Test captures", isDirectory: true)
    }

    enum Failure: LocalizedError {
        case noDisplay, encoding
        var errorDescription: String? {
            self == .noDisplay ? "No display was found to capture." : "The picture could not be saved."
        }
    }

    static func captureAll() async throws -> [URL] {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard !content.displays.isEmpty else { throw Failure.noDisplay }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)

        var files: [URL] = []
        for (index, display) in content.displays.enumerated() {
            let configuration = SCStreamConfiguration()
            // Same idea as the extension's live view: readable, but small.
            let scale = min(1, 1600 / Double(max(display.width, 1)))
            configuration.width = Int(Double(display.width) * scale)
            configuration.height = Int(Double(display.height) * scale)
            let image = try await SCScreenshotManager.captureImage(
                contentFilter: SCContentFilter(display: display, excludingWindows: []), configuration: configuration)
            guard let jpeg = NSBitmapImageRep(cgImage: image)
                .representation(using: .jpeg, properties: [.compressionFactor: 0.6]) else { throw Failure.encoding }
            // Fixed names, so each test replaces the last one.
            let file = folder.appendingPathComponent("display-\(index + 1).jpg")
            try jpeg.write(to: file, options: .atomic)
            files.append(file)
        }
        return files
    }
}
