import ClassGuardCore
import Foundation

// Runs as root, from launchd: at startup and once an hour.

if CommandLine.arguments.contains(UpdateStatus.versionArgument) { exit(0) }

guard geteuid() == 0 else {
    print("The updater has to run as root.")
    exit(1)
}
// No server yet: the profile may still be on its way.
guard let server = Config.serverURL else { exit(0) }
// Only a build signed with a Developer ID can tell which packages to trust.
guard let team = CodeSignature.ownTeam else {
    print("This copy is not signed, so it can't update itself.")
    exit(0)
}

let status = await Updater.run(MacUpdateSystem(server: server, team: team), previous: UpdateStatus.load(), now: Date())
do { try status.save() } catch { print("Could not save the update status: \(error.localizedDescription)") }
if let error = status.error { print(error) }
