import ClassGuardCore
import CMembership
import Foundation
import NetworkExtension
import os
import Security

/// Holds each new connection a student's apps make until it is known whether the
/// site may open. It learns the site's name, never the page or anything in it.
@objc(ClassGuardFilterProvider)
final class FilterProvider: NEFilterDataProvider {
    private struct Waiting {
        var flow: NEFilterFlow
        /// Held after its first bytes, and not when it was opened.
        var hasData: Bool
        var user: uid_t
    }

    private let log = Logger(subsystem: "org.classguard.mac.filter", category: "filter")
    // Everything below is only used on this queue.
    private let queue = DispatchQueue(label: "org.classguard.mac.filter")
    private var answers = SiteAnswers()
    private var administrators: [uid_t: Bool] = [:]
    private var apps: [Data: String] = [:]
    private var waiting: [String: [Waiting]] = [:]
    private var timer: DispatchSourceTimer?

    private static let administratorGroup: gid_t = 80
    private static let serverHost = Config.serverURL?.host?.lowercased()

    // MARK: Start and stop

    override func startFilter(completionHandler: @escaping (Error?) -> Void) {
        let everyone = ["0.0.0.0", "::"]
        let quic = everyone.map {
            NENetworkRule(remoteNetwork: NWHostEndpoint(hostname: $0, port: "443"), remotePrefix: 0,
                          localNetwork: nil, localPrefix: 0, protocol: .UDP, direction: .outbound)
        }
        let tcp = NENetworkRule(remoteNetwork: nil, remotePrefix: 0, localNetwork: nil, localPrefix: 0,
                                protocol: .TCP, direction: .outbound)
        let rules = (quic + [tcp]).map { NEFilterRule(networkRule: $0, action: .filterData) }
        apply(NEFilterSettings(rules: rules, defaultAction: .allow)) { [weak self] error in
            if let error { self?.log.error("could not start: \(error.localizedDescription, privacy: .public)") }
            completionHandler(error)
        }
        queue.async { [self] in
            let timer = DispatchSource.makeTimerSource(queue: queue)
            timer.schedule(deadline: .now(), repeating: 20, leeway: .seconds(2))
            timer.setEventHandler { [weak self] in self?.checkIn() }
            timer.resume()
            self.timer = timer
        }
    }

    override func stopFilter(with reason: NEProviderStopReason, completionHandler: @escaping () -> Void) {
        queue.async { [self] in
            timer?.cancel()
            timer = nil
            completionHandler()
        }
    }

    /// Hears whether to filter, and notices when the student's rules changed.
    private func checkIn() {
        guard let serial = Server.serialNumber else { return }
        let users = Array(administrators.keys)
        Task {
            // Accounts can be made administrators, or stop being one.
            let current = users.map { ($0, cg_user_is_member($0, Self.administratorGroup)) }
            let answer = await Self.ask(SiteQuestion(serialNumber: serial), timeout: 10)
            queue.async { [self] in
                for (user, isAdministrator) in current { administrators[user] = isAdministrator }
                guard let answer else { return answers.failed() }
                if answer.on != answers.isOn { log.notice("filtering: \(answer.on, privacy: .public)") }
                answers.received(answer)
            }
        }
    }

    private static func ask(_ question: SiteQuestion, timeout: TimeInterval) async -> SiteAnswer? {
        guard let data = try? await Server.post("site-filter", question, timeout: timeout) else { return nil }
        return try? JSONDecoder().decode(SiteAnswer.self, from: data)
    }

    // MARK: Connections

    override func handleNewFlow(_ flow: NEFilterFlow) -> NEFilterNewFlowVerdict {
        guard let flow = flow as? NEFilterSocketFlow, let user = Self.user(of: flow), user > 500,
              let remote = flow.remoteEndpoint as? NWHostEndpoint, !NetworkAddress.isLocal(remote.hostname) else { return .allow() }
        guard queue.sync(execute: { answers.isOn }) else { return .allow() }

        for name in [flow.remoteHostname, flow.url?.host, remote.hostname].compactMap({ $0 }) {
            guard case .found(let host) = SiteName.host(name) else { continue }
            switch decide(host, flow, user: user, hasData: false) {
            case .allow: return .allow()
            case .block: return .drop()
            case .ask: return .pause()
            }
        }
        return .filterDataVerdict(withFilterInbound: false, peekInboundBytes: 0,
                                  filterOutbound: true, peekOutboundBytes: SiteName.mostBytes)
    }

    override func handleOutboundData(from flow: NEFilterFlow, readBytesStartOffset offset: Int, readBytes: Data) -> NEFilterDataVerdict {
        guard let flow = flow as? NEFilterSocketFlow, offset == 0, let user = Self.user(of: flow) else { return .allow() }
        if flow.socketProtocol == IPPROTO_UDP { return SiteName.startsQUIC(readBytes) ? .drop() : .allow() }
        switch SiteName.inFirstBytes(readBytes) {
        case .none: return .allow()
        case .needsMore: return NEFilterDataVerdict(passBytes: 0, peekBytes: SiteName.mostBytes)
        case .found(let host):
            switch decide(host, flow, user: user, hasData: true) {
            case .allow: return .allow()
            case .block: return .drop()
            case .ask: return .pause()
            }
        }
    }

    // It ended before its name was known.
    override func handleOutboundDataComplete(for flow: NEFilterFlow) -> NEFilterDataVerdict { .allow() }
    override func handleInboundData(from flow: NEFilterFlow, readBytesStartOffset offset: Int, readBytes: Data) -> NEFilterDataVerdict { .allow() }
    override func handleInboundDataComplete(for flow: NEFilterFlow) -> NEFilterDataVerdict { .allow() }

    // MARK: Decisions

    private func decide(_ host: String, _ flow: NEFilterSocketFlow, user: uid_t, hasData: Bool) -> SiteAnswers.Decision {
        if host == Self.serverHost { return .allow }
        let token = flow.sourceAppAuditToken ?? flow.sourceProcessAuditToken
        return queue.sync {
            let app = token.flatMap { appID($0) }
            let decision = answers.decide(host: host, app: app, administrator: administrators[user])
            if decision == .ask { hold(Waiting(flow: flow, hasData: hasData, user: user), host: host, app: app) }
            return decision
        }
    }

    private func hold(_ flow: Waiting, host: String, app: String?) {
        let key = "\(flow.user)|\(host)|\(app ?? "")"
        waiting[key, default: []].append(flow)
        guard waiting[key]?.count == 1, let serial = Server.serialNumber else { return }
        let user = flow.user
        Task {
            // Looks in the directory, which can be slow.
            let administrator = cg_user_is_member(user, Self.administratorGroup)
            let answer = await Self.ask(SiteQuestion(serialNumber: serial, host: host, app: app), timeout: 3)
            queue.async { [self] in
                administrators[user] = administrator
                if let answer { answers.received(answer, host: host, app: app) } else { answers.failed() }
                let block = answers.decide(host: host, app: app, administrator: administrator) == .block
                if block { log.notice("blocked \(host, privacy: .private) for \(app ?? "?", privacy: .public)") }
                for held in waiting.removeValue(forKey: key) ?? [] {
                    if held.hasData {
                        resumeFlow(held.flow, with: block ? NEFilterDataVerdict.drop() : NEFilterDataVerdict.allow())
                    } else {
                        resumeFlow(held.flow, with: block ? NEFilterNewFlowVerdict.drop() : NEFilterNewFlowVerdict.allow())
                    }
                }
            }
        }
    }

    // MARK: Who is connecting

    /// An audit token is eight numbers. The second is the user it runs as.
    private static func user(of flow: NEFilterSocketFlow) -> uid_t? {
        guard let token = flow.sourceAppAuditToken ?? flow.sourceProcessAuditToken, token.count == 32 else { return nil }
        return token.withUnsafeBytes { $0.loadUnaligned(fromByteOffset: 4, as: UInt32.self) }
    }

    private func appID(_ token: Data) -> String? {
        if let known = apps[token] { return known }
        var code: SecCode?
        var staticCode: SecStaticCode?
        var info: CFDictionary?
        guard SecCodeCopyGuestWithAttributes(nil, [kSecGuestAttributeAudit: token] as CFDictionary, [], &code) == errSecSuccess, let code,
              SecCodeCopyStaticCode(code, [], &staticCode) == errSecSuccess, let staticCode,
              SecCodeCopySigningInformation(staticCode, [], &info) == errSecSuccess,
              let id = (info as? [String: Any])?[kSecCodeInfoIdentifier as String] as? String else { return nil }
        if apps.count > 500 { apps = [:] }
        apps[token] = id
        return id
    }
}
