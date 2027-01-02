# ClassGuard for Mac

The Mac part of ClassGuard. It ships inside the server: admins download it from **Device Fleet > Mac App**, and every Mac gets its settings from there. It is not a separate product to host or configure.

What it does today:

1. covers the screen until the student turns on Screen Recording, then gets out of the way by itself;
2. checks in with the server once a minute, reporting the Mac's serial number, name, signed-in user, macOS and app version, and whether the permission is on;
3. reports where the Mac is, only while the server asks for it: when the Mac is marked lost, or all the time if the school chose that;
4. counts how long each app is in front, when the server asks for it, and reports how long ago the Mac was started;
5. lets teachers lock the whole Mac, block apps and see the whole screen, and closes browsers other than Chrome if the school wants that;
6. blocks sites by name in every app, if the school wants that.

**It has not been tested on a real student Mac yet. Use it on test Macs only.** GitHub's Mac installs and tries every change (`packaging/test-app.sh`).

## How it finds the server

Every school runs the same signed app. The school's own details are in the profile or install script that its server generates: the server address and an enrollment key. The address comes from the server's TLS domain, so it works on and off campus as long as that name does. With two servers, use the name that points to the shared (VRRP) address. Macs need HTTPS with a trusted certificate, so a bare IP address won't work.

The enrollment key is the same on every Mac, and its user can read it. It only lets a Mac report its status and read the settings below.

Each Mac also has a key of its own. The installer makes it once, in `/Library/ClassGuard/device-key`, and later versions keep it. The server stores the hash of the first one it sees and ignores reports for that Mac without it, until an admin clicks **Allow new key** (needed after erasing a Mac or running `uninstall.sh`). The Mac's user can read this key too, so it stops one Mac from posing as another, but what a Mac says about itself is still not proof.

| Setting | Where it comes from |
| --- | --- |
| Pop-up on or off | Device Fleet > Mac App |
| Override codes | Each staff member's own, under Classroom > My Override Code |
| Pop-up for Location, and when Macs report where they are | Device Fleet > Mac App |
| Which Macs are lost | System > Lost Mode > Macs |
| Locks, app blocks | The live class page |
| Closing browsers other than Chrome | Device Fleet > Mac App |
| Filtering sites in every app | Device Fleet > Mac App, plus the profile downloaded while it is on |
| When app use is recorded | Device Fleet > Mac App |
| School name | The block page's school name, or Device Fleet > Mac App |

A Mac that starts up without reaching the server uses the values that were in the profile when it was downloaded. It has no override codes then, so an administrator of the Mac has to sign in, or someone has to connect it to the internet.

## How it updates

`ClassGuardUpdater` runs as root at startup and every minute, so students don't need to be administrators. It asks the server which version it ships and installs a newer one, at most once an hour. Admins can switch this off in Device Fleet > Mac App.

- **Update now** in the list of Macs makes the server send a `request` along. Each new one is done within a minute, also when updates are switched off or that version failed before. The app plays no part in it, so a student can't hold it up.
- **Only ClassGuard restarts.** An update never closes another app or restarts the Mac.
- **It keeps the app running.** A student can't quit ClassGuard for long: launchd restarts it, and every minute the updater loads the app again if someone unloaded it with `launchctl`, and resumes it if it was paused. An administrator of the Mac can still stop all of it.
- The new schedule of an updater from before 0.5.0 starts after the Mac's next restart. Until then it looks once an hour.

- **It only trusts its own developer.** macOS has to confirm the package's signature, and the signer has to be the team that signed the updater. The server can't change that. An expired certificate is refused too, so sign a new release before yours runs out.
- **It never goes back.** The version is read from inside the signed package and has to be newer than the installed one.
- **It keeps a way back.** The installed copy is backed up first. If the new one isn't intact or doesn't start, the old one is restored, the reason is shown in ClassGuard, and that version is left alone for a day. A backup left by a Mac that was switched off mid-update is dealt with on the next run.
- It lives in `/Library/ClassGuard`, not in the app, because administrators can change `/Applications` without a password.

Changing to a different developer team needs a new install by MDM or by hand.

## How it finds a lost Mac

- The answer to each check-in says how often to report, or not to. The app measures nothing otherwise, and forgets what it had when the server stops asking. The server also discards a location it didn't ask for.
- It runs as the signed-in user, so a Mac that is off, offline or at the login window doesn't report.
- No profile can grant Location silently. The pop-up can wait for it, on its own line. It shows macOS's own question first, and System Settings if that was refused. If Location Services is off for the whole Mac, the pop-up stays away, because a student may not be able to turn it on.
- macOS 27 can suggest "Allow" through the `com.apple.configuration.app.settings` declaration. This app doesn't use that yet.
- `packaging/ClassGuard.entitlements` holds the location entitlement, which macOS requires with the hardened runtime.
- The ClassGuard menu says when the school can see where the Mac is.

## How it counts app use

- Every 5 seconds it looks at which app is in front. It counts only while a display is on, the screen is unlocked, no screen saver runs and there was input in the last 10 minutes, or what the school chose under **Settings > DNS & Retention**. It needs no permission.
- While an app keeps the display on, such as a video, a call or a presentation (`pmset -g assertions` shows which), it counts for up to 2 hours without input. A Mac left like that overnight doesn't count all night.
- Other apps with an icon in the Dock count as open in the background during that time, except Finder, which is always open. Background time never adds to screen time.
- It also keeps when each app was in front, to the minute: for every minute, the app that was in front longest. Time asleep counts as nothing.
- Two displays don't count twice, because only one app is in front. Another user's session on the same Mac counts only while it's the one on the screen.
- Totals per app and day go out with the check-in. Unsent ones are kept in `~/Library/Application Support/ClassGuard/app-use.json` for up to 31 days.
- What is being sent keeps its number until the server confirms it, so a lost reply doesn't count the same time twice.
- For "School hours only", the server sends the hours and the Mac compares them with its own clock.
- If that clock is more than 2 minutes off, the Mac uses the server's time instead.
- When the server says not to record, unsent totals are thrown away.
- The ClassGuard menu says when the school can see which apps are open and used, and when.

## How teachers control a Mac

- The app keeps one request open on the server (`POST /mac-app/live`). The server answers when something changes for the student the Mac is assigned to, or after 25 seconds, and the app asks again. It needs no open port on the Mac.
- Every answer holds everything that should be on, with how long it lasts. A Mac that loses its connection keeps a lock or block until that time is up. One that restarts without a connection starts without them.
- **Locks** use the pop-up's windows. A blocked app is asked to quit, and forced to after 15 seconds. An app that is opened while blocked is closed at once. Apps are matched by bundle ID and by the ID they were signed with.
- **The screen** is captured only when someone is looking, sent once and never saved. The server ignores pictures it didn't ask for. The menu bar icon turns into an eye.
- **Chrome only** closes every app that says it opens web pages, except Chrome, and does nothing on a Mac without Chrome.
- **Lockdown tests** close every app except Chrome and the school's list (Policies & Safety > Lockdown Tests). The student gets 10 seconds to save, then apps are asked to quit. After 15 more seconds the ones that are still open are hidden until the test ends. macOS only asks an app to hide, and one that shows a question or is stuck does not, so its windows are covered instead. Apps opened during the test are closed at once.
- None of this applies to administrators of the Mac (unless the server sends `gate_administrators`), and locks stay away during Safe Exam Browser.
- **Teacher Override** is the only button on a locked Mac. Each staff member has their own code, which ends that lock on any student's Mac. The lock screen names who locked it. A code ends only the lock that shows (each has an `id`), so a new one covers the Mac again. After 5 wrong codes there is a wait of a minute.
- The Mac checks codes by itself (`StaffCode.swift`), so they work offline too. With each check-in it gets a fingerprint of every code, made with PBKDF2 and its own serial number, and keeps those in memory only. Every code that is typed is reported (`POST /mac-app/override`), right or wrong, and waits in a file while the Mac is offline. The report is signed with the PBKDF2 hash, so a student who reads the fingerprints can't blame a teacher or unlock Chrome. The server then unlocks the student in Chrome and on the class page, unless the Mac was locked again since (`backend/src/services/staffCodes.js`).

## How it filters sites

- `ClassGuardFilter` is a network content filter (`NEFilterDataProvider`) in a system extension inside the app. macOS runs it as root and hands it every new connection. It never sees pages, only the site's name: from macOS, or from the first bytes of the connection (the TLS server name or the HTTP host).
- It asks the server about each name (`POST /mac-app/site-filter`), with the signing ID of the app, and remembers the answer for up to 5 minutes. The rules are in `backend/src/services/macSiteFilter.js`. Three times a minute it hears whether the rules changed, and then forgets its answers.
- QUIC to a site macOS has no name for is dropped, because it hides the name. Apps then use an ordinary connection.
- **It lets everything through when in doubt:** until the server has answered, for 20 seconds after a question went unanswered (each waits at most 3 seconds), for connections without a name, on the local network, for system processes and for administrators of the Mac.
- Encrypted Client Hello hides the name. Apple gives a filter no way around that.
- The profile allows the extension and turns the filter on (`com.apple.system-extension-policy` and `com.apple.webcontent-filter`). The app still has to ask macOS to load it (`SiteFilterInstaller.swift`). Installed by hand, macOS asks an administrator.
- **Updates.** The filter has its own version in `packaging/Filter-Info.plist`, raised only when the filter itself changes. With the same version, macOS leaves the running filter alone, so an ordinary app update doesn't touch it. `build.sh` stops if the filter changed and its version didn't (`packaging/filter-version.sh`).
- A new filter replaces the old one only outside school hours and when nobody is using the Mac: just after it started, while the screen is locked, or after 5 minutes without a touch (`FilterUpdate.swift`). The server says when that is, and **Update now** does it right away. Until then the old one goes on working. On a MacBook with macOS 27.3, macOS replaced it without a restart and no connection failed. If macOS still wants a restart, the ClassGuard menu and the list of Macs say so, and nothing covers the screen for it.
- To see what it does: `log stream --predicate 'subsystem == "org.classguard.mac.filter"'`, and `systemextensionsctl list`.
- `uninstall.sh` unloads the filter too. Run it before removing the profile, because macOS asks an administrator otherwise.
- `packaging/test-setup.sh` tries the setup screen with a person: turning on the real permissions, turning one off again, and a teacher's lock with Teacher Override. It uses a signed build, and works like `test-filter.sh` below. The test profile needs `GateEnabled` and `GateLocation` on.
- To try a real update of the filter too, put an older signed and notarized package with another filter version at `dist/old.pkg`. GitHub's Mac can't load a system extension. `packaging/test-filter.sh` tries the signed app on a real Mac, against a stand-in server on that Mac. If an MDM manages that Mac, first push a copy of the profile with `http://localhost:8444` as `ServerURL`, `GateEnabled` off and the site filter on, and remove it from the MDM afterwards.

## How the pop-up behaves

- It appears when the server says so. The profile lets a standard user approve Screen Recording. On a Mac without the profile, macOS asks for an administrator, and the pop-up says to get help from tech staff.
- It lists everything the school asks for. A line that's on has a green check mark. A line that isn't has a button that opens the right page of System Settings. After the last one it shows "You're all set" for 4 seconds. The menu bar menu has the same check marks and links.
- The line to do now has numbered steps. While System Settings is open, a small card beside it repeats them.
- The website filter has a line too when the school uses it, but the Mac is never held up for it, because a student can't always allow it.
- For up to 20 seconds after it starts, it waits to hear from the server before covering the screen.
- **Open Settings** lowers the pop-up behind System Settings. Switching to any other app covers the screen again.
- It never covers the screen for a user who is an administrator of the Mac, so an admin can't lock themselves out. A server newer than 0.33.0 can turn that off with `gate_administrators`.
- It checks the permission every 2 seconds, and comes back if the switch is turned off later.
- It stays away while Safe Exam Browser is running.
- A Mac that starts without reaching the server uses the settings in its profile. On a Mac without the profile, nothing is covered until it reaches the server.
- If the permission check fails, it does nothing instead of locking the Mac.
- **Ways out for IT:** their own override code with the **Pause Mac setup** permission (Control-Option-Command-U on the setup screen shows the field; one hour, works offline), signing in as an administrator of the Mac, **Never cover** in the list of Macs, switching the pop-up off in Device Fleet > Mac App, or `packaging/uninstall.sh`. Log Out, Restart and Shut Down also stay available, but the app starts again. Force Quit is off while the screen is covered.

## Build a release

Apple only lets a Mac that holds the signing certificates do this, so a server can't build its own copy. Whoever makes a ClassGuard release does it once, on a Mac with Xcode 16 or later. Raise the version in `packaging/Info.plist`, then:

```bash
cd mac-app
swift test
SIGN_APP="Developer ID Application: Your Organization (TEAMID)" \
SIGN_INSTALLER="Developer ID Installer: Your Organization (TEAMID)" \
NOTARY_PROFILE="your-saved-login" \
APP_PROFILE="path/to/ClassGuard.provisionprofile" \
FILTER_PROFILE="path/to/ClassGuard_Filter.provisionprofile" \
packaging/build.sh
```

Save the notary login once with `xcrun notarytool store-credentials`. If an old and a new certificate have the same name, use their SHA-1 hashes from `security find-identity -v` instead.

The two provisioning profiles come from the same Apple developer account. Register the App IDs `org.classguard.mac` (Network Extensions, System Extension) and `org.classguard.mac.filter` (Network Extensions), then make a **Developer ID** profile for each. They expire too. `WITHOUT_FILTER=1` builds without them and without the site filter.

The server adds the version to the name when someone downloads it. This saves `ClassGuard.pkg` and `release.json` in `backend/src/data/mac-app/`. Commit both. A test fails if the version there isn't the one in `Info.plist`. The **Mac app** check then installs the signed package and tries an update for real (`packaging/test-update.sh`). Without the two files, Device Fleet > Mac App says the app isn't included.

## Install

Everything is on **Device Fleet > Mac App**.

- **MDM:** add the profile, then the package. Assign the profile first.
- **By hand:** (don't double-click `ClassGuard.pkg`: it has no server address in it) download the installer script on the Mac and run it with `sudo bash`. It also updates an older copy, so an MDM can run it as a command.

For the first test, use one supervised Mac with a **standard** (not administrator) student account.

## Test checklist

| # | Do this | Expected |
| --- | --- | --- |
| 1 | Log in as the student | The pop-up covers every display |
| 2 | Try Command-Tab, Mission Control, Spotlight and a second Space | No other app is usable |
| 3 | Click **Open Settings** next to Screen Recording | The Screen Recording page opens above the pop-up, with ClassGuard listed |
| 4 | Click a different app | The pop-up covers the screen again |
| 5 | Turn the switch on | No administrator password is needed; a green check mark shows, then "You're all set", then the pop-up goes away |
| 6 | Open the student's **Live View** in ClassGuard, with Notes in front on the Mac | The picture shows Notes, and the shield in the menu bar turns into an eye |
| 7 | **Block Apps** on the live class page, choose an app, then reopen it on the Mac | It quits, and quits again when reopened |
| 8 | Restart and log in | No pop-up, and the menu shows a green check mark for Screen Recording |
| 9 | Turn the switch off | The pop-up returns |
| 10 | Force-quit ClassGuard | It comes back by itself |
| 11 | With Wi-Fi off, press Control-Option-Command-U on the setup screen and type an override code with **Pause Mac setup** | The pop-up goes away for an hour, and the use is listed under **Staff Override Codes** once the Mac is online. The screen has no button for it |
| 12 | Start Safe Exam Browser while the pop-up is up | The pop-up gets out of the way |
| 13 | Use the pop-up with VoiceOver on | Every step and button is read aloud |
| 14 | Open **Device Fleet > Mac App** in ClassGuard | The Mac is listed, with the right user and permission |
| 15 | Turn the permission off, then switch the pop-up off in ClassGuard | The pop-up goes away within about a minute |
| 16 | Repeat on a network outside the school | The Mac still shows as online |
| 17 | Turn on **Cover the screen until Location is on**, then click **Turn On** next to Location and **Allow** as a **standard** user | macOS's question shows above the pop-up, and the pop-up goes away within a few seconds |
| 18 | Repeat on another Mac, but click **Don't Allow**, then follow the new steps | The Location page opens. Write down whether it asks for an administrator |
| 19 | Mark the Mac lost in **Lost Mode > Macs** | A place shows within a few minutes, and the Mac's menu says it is marked lost |
| 20 | Mark it found | The menu line goes away within about a minute, and no new places arrive |
| 21 | After a later ClassGuard update with a new Mac app, leave the Mac on for an hour | The page shows the new version, and the pop-up doesn't come back |
| 22 | Use Notes for a few minutes, then open **Device Fleet > Mac App Use** | Notes is listed for the assigned student as **In use**, with about the right time. Other open apps are listed as **Background**. Click the student, then the day, to see the times |
| 23 | Leave the Mac untouched for 10 minutes with an app open, then lock it | Set the time without a touch to 5 minutes first. At most 5 of those minutes are added. Repeat with a full-screen video playing: all 10 are added. Close the lid instead: nothing more is added |
| 24 | Restart the Mac | **Uptime** starts again from zero |
| 25 | Click **Lock Mac**, then try Command-Tab, Spotlight, a full-screen app and Force Quit on the Mac | The lock covers every display within a few seconds, says who locked it, and nothing gets past it |
| 26 | Turn off the Mac's Wi-Fi while it is locked, turn it on again and click **Unlock** | It stays locked, then unlocks |
| 27 | Lock it again, click **Teacher Override** and type a wrong code, then your own | The Mac and Chrome unlock, and so does the card on the class page. Both codes are listed under **Staff Override Codes**, with your name. **Lock Mac** works again |
| 28 | Turn on **Close browsers other than Google Chrome** and open Safari | Safari closes, and a message says to use Chrome |
| 29 | Sign in to the Mac as an administrator and click **Lock Mac** | The Mac isn't covered |
| 30 | Turn on **Filter websites in every app**, push the new profile, then open a blocked site in Safari and in Firefox | macOS asks nothing, the list says **Site filter: On**, and the site doesn't open. Write it down if macOS does ask |
| 31 | Open an allowed site, make a video call, and use Mail, the App Store and a printer | Everything works as before |
| 32 | Start Focus for the class, then open a site that isn't on its list in Safari | It doesn't open within about 20 seconds, and a message says why |
| 33 | Stop the ClassGuard server, wait a minute and open a new site | It opens, with at most a few seconds' delay |
| 34 | Restart the Mac with the filter on | The internet works right after signing in |
| 35 | Start a lockdown test for the student with unsaved work in TextEdit and another app open | A message gives 10 seconds to save. The other app closes, TextEdit asks to save and is hidden or covered 15 seconds later. Safari closes at once when it is opened. When the test ends, TextEdit is back with the work |

Write down the macOS version with the results, because Apple changes this area often.

To remove everything, run `sudo packaging/uninstall.sh` and remove the profile in your MDM.
