import CMembership
import Darwin

/// Is the signed-in user an administrator of this Mac?
enum Administrator {
    private static let adminGroup: gid_t = 80

    static func check() async -> Bool {
        // A directory lookup can be slow, so it stays off the main thread.
        await Task.detached(priority: .utility) { cg_user_is_member(getuid(), adminGroup) }.value
    }
}
