import Foundation
import NetworkExtension

// macOS starts this as root and keeps it running while the filter is on.
autoreleasepool { NEProvider.startSystemExtensionMode() }
dispatchMain()
