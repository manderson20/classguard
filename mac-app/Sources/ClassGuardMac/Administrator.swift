import Darwin

/// Is the signed-in user an administrator of this Mac? Groups inside the admin
/// group count too.
enum Administrator {
    private static let adminGroup: gid_t = 80

    static func check() async -> Bool {
        // A directory lookup can be slow, so it stays off the main thread.
        await Task.detached(priority: .utility) { isMember() }.value
    }

    /// An error counts as "not an administrator".
    private static func isMember() -> Bool {
        var user = [UInt8](repeating: 0, count: 16)
        var group = [UInt8](repeating: 0, count: 16)
        var member: Int32 = 0
        guard mbr_uid_to_uuid(getuid(), &user) == 0,
              mbr_gid_to_uuid(adminGroup, &group) == 0,
              mbr_check_membership(&user, &group, &member) == 0 else { return false }
        return member == 1
    }
}
