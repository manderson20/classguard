import ClassGuardCore
import Foundation

// Runs as root, from launchd: at startup and every minute. It looks for an update
// once an hour, or right away when the server asks for it.

if CommandLine.arguments.contains(UpdateStatus.versionArgument) { exit(0) }

guard geteuid() == 0 else {
    print("The updater has to run as root.")
    exit(1)
}
let onlyIfDue = CommandLine.arguments.contains(UpdateStatus.ifDueArgument)
if onlyIfDue { Agent.keepRunning() }

// No server yet: the profile may still be on its way.
guard let server = Config.serverURL else { exit(0) }
// Only a build signed with a Developer ID can tell which packages to trust.
guard let team = CodeSignature.ownTeam else {
    if !onlyIfDue { print("This copy is not signed, so it can't update itself.") }
    exit(0)
}

let previous = UpdateStatus.load()
let status = await Updater.run(MacUpdateSystem(server: server, team: team), previous: previous, now: Date(), onlyIfDue: onlyIfDue)
guard status != previous else { exit(0) }
do { try status.save() } catch { print("Could not save the update status: \(error.localizedDescription)") }
if let error = status.error { print(error) }
