# ClassGuard for Windows and Linux

The app for student computers that aren't Chromebooks or Macs. It does what the
Mac app (`mac-app/`) does, except for filtering websites and finding lost
computers. One program for each system, written in Go without any other parts
to install.

## How it works

- **The service** runs as Windows itself or as root, from start to shutdown. It
  talks to the server, holds the keys, counts app use, checks override codes and
  installs updates.
- **The agent** is the same program, started by the service on the screen of
  whoever is signed in. It draws the lock screen, closes blocked apps and takes
  the pictures for Live View. It also belongs to Windows or root, so a student
  can't end it, and the service starts it again if it stops.
- They talk over a pipe. Nothing listens on the network.

On Windows, the lock screen is on a desktop of its own, as the Windows sign-in
screen is. Alt+Tab, the Start menu and the taskbar don't exist there. On Linux it
covers every display, and holds the keyboard and the mouse.

| Folder | What is in it |
|---|---|
| `internal/core` | Rules without any system: app use, codes, locks, updates |
| `internal/screen` | Draws the lock screen, messages and icon |
| `internal/service` | The service |
| `internal/agent` | The agent |
| `internal/windows`, `internal/linux` | What only one system needs |
| `release` | Makes `release.json` and signs updates |
| `testserver` | Stands in for the server, and the tests on real machines |

The server's side is `backend/src/routes/pcApp.js` and `services/pcApp.js`. It
shares its tables, locks, app blocks and codes with the Mac app.

## Building and testing

```
go test ./...
./build.sh                              # dist/classguard.exe and dist/classguard
go run . pictures /tmp                  # every screen as a picture
```

`.github/workflows/pc-app.yml` installs the app on a Windows and a Linux machine
of GitHub, signs a student in, and tries the lock, the codes, app blocks, Live
View, app use, updates and removing it.

To change the icon or what Windows shows under Properties, edit `winres/` and run
`go run github.com/tc-hib/go-winres@v0.3.3 make --arch amd64`.

## A release

1. Raise `Version` in `internal/version.go` and in `winres/winres.json` (then
   make that file again, as above).
2. `./build.sh ../backend/src/data/pc-app`
3. `go run ./release make ../backend/src/data/pc-app`
4. Commit all three files. The workflow builds them again and compares.

### Signing updates

The app only installs an update signed with the key it was built with, so that
someone who breaks into a ClassGuard server can't put their own program on every
computer. Without a key it never updates itself. Once, before the first real
release:

1. On the Mac that signs releases: `release/mac.sh key`. It keeps the private key in
   the Keychain and shows the public one. (Anywhere else: `go run ./release key`.)
2. Put the public key in `release-key.pub` and commit it, then make the release again.
3. `release/mac.sh copy` copies the private key. Keep it in a password manager too:
   if it is lost, every computer has to be installed again. Never put it in the
   repository. Whoever has it can put programs on every computer.

Then sign each release: `release/mac.sh sign ../backend/src/data/pc-app/release.json`
shows the signed file, to put in its place. With the private key in
`CLASSGUARD_SIGNING_KEY`, step 3 of a release signs by itself. `go run ./release check
../backend/src/data/pc-app` tells whether it worked, and the workflow checks it too.

Computers that got the app before the key was there have to be installed again once.

This is separate from the signature that Windows shows in its warnings. For that,
`classguard.exe` has to be signed with a certificate. The server adds the school's
settings to the end of the file, which breaks such a signature, so the settings
have to travel next to the file then (`classguard.exe --server https://… --key …`
already works).

## What it can't do

- **Linux with Wayland.** It lets no program cover or see the screen. The app says so
  in the list of computers. X11 desktops work.
- **Linux text consoles.** Ctrl+Alt+F3 leaves the desktop, and what someone with an
  account does there is not locked.
- **Screen readers** can't read the lock screen.
- **Computers with ARM processors.**
- **Administrators** of the computer are never locked, and can remove the app.

## Trying it on a real computer

Use a computer you can spare and a student account without administrator rights.

1. Install it. The computer appears in the list within a minute, with the student.
2. Lock it from the class page. Try Alt+Tab, the Windows key, Ctrl+Alt+Delete,
   touch gestures, a second display, and closing and opening the lid.
3. Unlock it with your own code, also with Wi-Fi off.
4. Block an app that is open, with unsaved work in it.
5. Start a lockdown test with unsaved work open. Save nothing. After 25 seconds only
   Chrome is left, the work is minimized, and a new app closes at once. End the test:
   the work is still there.
6. Look at the screen in Live View.
7. Restart during a lock. It should come back locked.
8. Sign in as another student, as staff and as an administrator.
