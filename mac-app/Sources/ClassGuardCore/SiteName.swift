import Foundation

/// Finds the name of the site in the first bytes an app sends. Chrome, Firefox
/// and most other apps look the address up themselves, so macOS only knows a
/// number, but the name is still in how nearly every connection starts.
public enum SiteName: Equatable {
    case found(String)
    /// Looks right so far, but the name hasn't been sent yet.
    case needsMore
    /// Not a web connection, or one that gives no name.
    case none

    /// Enough for any normal start of a connection.
    public static let mostBytes = 16_384

    public static func inFirstBytes(_ data: Data) -> SiteName {
        let bytes = [UInt8](data.prefix(mostBytes))
        guard let first = bytes.first else { return .needsMore }
        let result = first == 0x16 ? inTLS(bytes) : inHTTP(bytes)
        return result == .needsMore && bytes.count >= mostBytes ? .none : result
    }

    /// QUIC (what HTTP/3 uses) encrypts its first bytes. Apps fall back to an
    /// ordinary connection when it doesn't get through.
    public static func startsQUIC(_ data: Data) -> Bool {
        guard let first = data.first else { return false }
        return first & 0xC0 == 0xC0
    }

    // MARK: TLS

    private struct Reader {
        let bytes: ArraySlice<UInt8>
        var at: Int
        init(_ bytes: ArraySlice<UInt8>) { self.bytes = bytes; at = bytes.startIndex }
        var left: Int { bytes.endIndex - at }

        mutating func number(_ size: Int) -> Int? {
            guard left >= size else { return nil }
            defer { at += size }
            return bytes[at..<at + size].reduce(0) { $0 << 8 | Int($1) }
        }
        mutating func take(_ count: Int) -> ArraySlice<UInt8>? {
            guard left >= count else { return nil }
            defer { at += count }
            return bytes[at..<at + count]
        }
        /// Something that starts with its own length.
        mutating func block(_ size: Int) -> ArraySlice<UInt8>? { number(size).flatMap { take($0) } }
    }

    private static func inTLS(_ bytes: [UInt8]) -> SiteName {
        // The message can be split over several records.
        var records = Reader(bytes[...])
        var message: [UInt8] = []
        while records.left > 0 {
            guard let type = records.number(1) else { break }
            guard type == 0x16 else { return .none }
            guard let version = records.number(2) else { break }
            guard version >> 8 == 3 else { return .none }
            guard let length = records.number(2) else { break }
            message += records.take(min(length, records.left)) ?? []
            if let complete = clientHello(message) { return complete }
        }
        return .needsMore
    }

    /// nil while the message isn't complete.
    private static func clientHello(_ message: [UInt8]) -> SiteName? {
        var outer = Reader(message[...])
        guard let type = outer.number(1) else { return nil }
        guard type == 1 else { return SiteName.none }
        guard let body = outer.block(3) else { return nil }
        var hello = Reader(body)
        guard hello.take(34) != nil, hello.block(1) != nil, hello.block(2) != nil, hello.block(1) != nil,
              let extensions = hello.block(2) else { return SiteName.none }
        var list = Reader(extensions)
        while let id = list.number(2), let content = list.block(2) {
            guard id == 0 else { continue }
            var names = Reader(content)
            guard names.number(2) != nil, names.number(1) == 0, let name = names.block(2) else { return SiteName.none }
            return host(String(decoding: name, as: UTF8.self))
        }
        return SiteName.none
    }

    // MARK: HTTP

    private static let methods = ["GET ", "POST ", "HEAD ", "PUT ", "DELETE ", "OPTIONS ", "PATCH ", "CONNECT "]

    private static func inHTTP(_ bytes: [UInt8]) -> SiteName {
        let text = String(decoding: bytes, as: UTF8.self)
        guard let method = methods.first(where: { text.hasPrefix($0) || $0.hasPrefix(text) }) else { return .none }
        guard text.hasPrefix(method) else { return .needsMore }
        let end = text.range(of: "\r\n\r\n")
        let head = end.map { text[..<$0.lowerBound] } ?? text[...]
        // The last line may still be arriving.
        let lines = head.components(separatedBy: "\r\n").dropLast(end == nil ? 1 : 0)
        for line in lines.dropFirst() where line.lowercased().hasPrefix("host:") {
            return host(String(line.dropFirst(5)))
        }
        return end == nil ? .needsMore : .none
    }

    /// Without spaces and port, and only if it is a name and not an address.
    public static func host(_ text: String) -> SiteName {
        var name = text.trimmingCharacters(in: .whitespaces).lowercased()
        if name.hasPrefix("[") { return .none }
        if let colon = name.firstIndex(of: ":") {
            guard name[name.index(after: colon)...].allSatisfy(\.isNumber) else { return .none }
            name = String(name[..<colon])
        }
        while name.hasSuffix(".") { name.removeLast() }
        let isName = name.range(of: #"^[a-z0-9_-]+(\.[a-z0-9_-]+)*\.[a-z0-9-]*[a-z][a-z0-9-]*$"#, options: .regularExpression) != nil
        return isName && name.count <= 253 ? .found(name) : .none
    }
}

public enum NetworkAddress {
    /// The Mac itself or the network it is on: printers, school servers, and the
    /// block page that the DNS filter sends students to.
    public static func isLocal(_ text: String) -> Bool {
        let address = text.split(separator: "%").first.map(String.init) ?? text
        var v4 = in_addr()
        if inet_pton(AF_INET, address, &v4) == 1 { return isLocal(withUnsafeBytes(of: v4) { [UInt8]($0) }) }
        var v6 = in6_addr()
        guard inet_pton(AF_INET6, address, &v6) == 1 else { return false }
        let b = withUnsafeBytes(of: v6) { [UInt8]($0) }
        if b[0..<10].allSatisfy({ $0 == 0 }), b[10] == 0xFF, b[11] == 0xFF { return isLocal(Array(b[12...])) }
        return b[0] & 0xFE == 0xFC || (b[0] == 0xFE && b[1] & 0xC0 == 0x80) || (b[0..<15].allSatisfy { $0 == 0 } && b[15] <= 1)
    }

    private static func isLocal(_ b: [UInt8]) -> Bool {
        switch b[0] {
        case 0, 10, 127: return true
        case 172: return (16...31).contains(b[1])
        case 192: return b[1] == 168
        case 169: return b[1] == 254
        case 100: return (64...127).contains(b[1])
        default: return false
        }
    }
}
