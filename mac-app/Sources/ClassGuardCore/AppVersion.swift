/// A version such as 0.3.0, compared number by number.
public struct AppVersion: Comparable, CustomStringConvertible {
    public let description: String
    private let parts: [Int]

    public init?(_ text: String) {
        let pieces = text.split(separator: ".", omittingEmptySubsequences: false)
        guard (1...4).contains(pieces.count),
              pieces.allSatisfy({ !$0.isEmpty && $0.allSatisfy { ("0"..."9").contains($0) } }) else { return nil }
        let numbers = pieces.compactMap { Int($0) }
        guard numbers.count == pieces.count else { return nil }
        description = text
        parts = numbers + Array(repeating: 0, count: 4 - numbers.count)
    }

    public static func == (a: AppVersion, b: AppVersion) -> Bool { a.parts == b.parts }
    public static func < (a: AppVersion, b: AppVersion) -> Bool { a.parts.lexicographicallyPrecedes(b.parts) }
}
