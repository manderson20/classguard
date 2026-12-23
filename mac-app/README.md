# ClassGuard for Mac: test build

A small app that proves three things on one student Mac before the full app is built:

1. a full-screen pop-up that stays until the student turns on Screen Recording, then goes away by itself;
2. a capture of the whole screen, not only the Chrome tab;
3. quitting a chosen app and keeping it closed.

It has no network code. It does not talk to a ClassGuard server, and test captures stay on the Mac. **Do not deploy it to more than your test Macs.**

## How the pop-up behaves

- It appears only when a profile sets `GateEnabled`. The same profile lets a standard user approve Screen Recording, so a Mac without the profile never shows a pop-up its student can't clear.
- **Open System Settings** lowers the pop-up behind System Settings. Switching to any other app covers the screen again.
- It checks the permission every 2 seconds, and comes back if the switch is turned off later.
- It stays away while Safe Exam Browser is running.
- If the permission check fails, it does nothing instead of locking the Mac.
- **Ways out for IT:** the staff unlock code (one hour, works offline), `GateEnabled` set to false in the profile, or `packaging/uninstall.sh`. Force Quit, Log Out, Restart and Shut Down also stay available, but the app starts again.

## Build

You need a Mac with Xcode 16 or later, on macOS 14 or later.

```bash
cd mac-app
swift test
SIGN_APP="Developer ID Application: Your District (TEAMID)" \
SIGN_INSTALLER="Developer ID Installer: Your District (TEAMID)" \
packaging/build.sh
```

This makes `dist/ClassGuard-test.pkg`. The pull request's **Mac app** check also builds one, but it is not signed with your Developer ID, so the Mosyle profile will not match it.

## Install on one test Mac

Use a supervised Mac and a **standard** (not administrator) student account.

1. Build the signed package as above.
2. Install it on your own Mac, or use `dist/ClassGuard.app` directly.
3. Pick an unlock code of at least 10 characters and get its hash:
   `/Applications/ClassGuard.app/Contents/MacOS/ClassGuardMac --hash-code`
4. Fill in the placeholders in `packaging/classguard-mac-test.mobileconfig`.
5. In Mosyle, assign the profile to the test Mac **first**, then the package.

## Test checklist

| # | Do this | Expected |
| --- | --- | --- |
| 1 | Log in as the student | The pop-up covers every display |
| 2 | Try Command-Tab, Mission Control, Spotlight and a second Space | No other app is usable |
| 3 | Click **Open System Settings** | The Screen Recording page opens above the pop-up, with ClassGuard listed |
| 4 | Click a different app | The pop-up covers the screen again |
| 5 | Turn the switch on | No administrator password is needed; the pop-up goes away within a few seconds |
| 6 | **CG Test** menu > **Take test capture** with Notes in front | The picture shows Notes |
| 7 | **CG Test** > **Block an app for 5 minutes** > choose an app, then reopen it | It quits, and quits again when reopened |
| 8 | Restart and log in | No pop-up, and the menu says Screen Recording is on |
| 9 | Turn the switch off | The pop-up returns |
| 10 | Force-quit ClassGuard | It comes back by itself |
| 11 | Use the staff unlock code with Wi-Fi off | The pop-up goes away for an hour |
| 12 | Start Safe Exam Browser while the pop-up is up | The pop-up gets out of the way |
| 13 | Use the pop-up with VoiceOver on | Every step and button is read aloud |

Write down the macOS version with the results, because Apple changes this area often.

To remove everything, run `sudo packaging/uninstall.sh` and remove the profile in Mosyle.
