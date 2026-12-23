// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "ClassGuardMac",
    platforms: [.macOS(.v14)],
    targets: [
        // Decisions only, no AppKit, so they can be unit tested.
        .target(name: "ClassGuardCore"),
        .executableTarget(name: "ClassGuardMac", dependencies: ["ClassGuardCore"]),
        .testTarget(name: "ClassGuardCoreTests", dependencies: ["ClassGuardCore"]),
    ]
)
