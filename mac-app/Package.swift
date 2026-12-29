// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "ClassGuardMac",
    platforms: [.macOS(.v14)],
    targets: [
        // Decisions only, no AppKit, so they can be unit tested.
        .target(name: "ClassGuardCore"),
        .target(name: "CMembership"),
        .executableTarget(name: "ClassGuardMac", dependencies: ["ClassGuardCore", "CMembership"]),
        // Runs as root, so it is separate from the app and as small as possible.
        .executableTarget(name: "ClassGuardUpdater", dependencies: ["ClassGuardCore"]),
        .testTarget(name: "ClassGuardCoreTests", dependencies: ["ClassGuardCore"]),
    ]
)
