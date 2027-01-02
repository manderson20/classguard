#!/bin/bash
# Temporary: what hides an app that doesn't quit?
set -uo pipefail
w=$(mktemp -d); cd "$w"
cat > essay.swift <<'S'
import AppKit
final class D: NSObject, NSApplicationDelegate {
    var window: NSWindow!
    let kind = Bundle.main.bundleIdentifier!.components(separatedBy: ".").last!
    func applicationDidFinishLaunching(_ n: Notification) {
        window = NSWindow(contentRect: NSRect(x: 300, y: 300, width: 500, height: 300), styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
        window.title = kind; window.makeKeyAndOrderFront(nil)
        if kind == "hung" { DispatchQueue.main.asyncAfter(deadline: .now() + 1) { sleep(600) } }
    }
    func applicationShouldTerminate(_ a: NSApplication) -> NSApplication.TerminateReply {
        let alert = NSAlert(); alert.messageText = "Save your work?"; alert.addButton(withTitle: "Save"); alert.addButton(withTitle: "Cancel")
        if kind == "alert" { alert.runModal(); return .terminateCancel }
        if kind == "sheet" { alert.beginSheetModal(for: window) { _ in a.reply(toApplicationShouldTerminate: false) }; return .terminateLater }
        return .terminateCancel
    }
}
let d = D(); NSApplication.shared.delegate = d; NSApp.setActivationPolicy(.regular); NSApp.run()
S
cat > hider.swift <<'S'
import AppKit
let id = CommandLine.arguments[1]
func shown(_ pid: pid_t) -> Int {
    (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []).filter { $0[kCGWindowOwnerPID as String] as? pid_t == pid }.count
}
func wait(_ s: Double) { RunLoop.main.run(until: Date().addingTimeInterval(s)) }
guard let app = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == id }) else { print(id, "not running"); exit(0) }
let pid = app.processIdentifier
print(id, "start: windows", shown(pid), "hidden", app.isHidden, "active", app.isActive)
print("  terminate ->", app.terminate()); wait(5)
print("  after quit: gone", app.isTerminated, "windows", shown(pid))
if app.isTerminated { exit(0) }
for i in 1...3 { print("  hide", i, "->", app.hide()); wait(2); print("    hidden", app.isHidden, "windows", shown(pid)) }
if let other = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == "com.google.Chrome" }) {
    print("  activate Chrome ->", other.activate(options: [.activateAllWindows])); wait(2)
    print("    front", NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "?", "hidden", app.isHidden, "windows", shown(pid))
    print("  hide ->", app.hide()); wait(2); print("    hidden", app.isHidden, "windows", shown(pid))
}
print("  unhide ->", app.unhide()); wait(1); print("    hidden", app.isHidden, "windows", shown(pid))
app.forceTerminate()
S
swiftc -o essay essay.swift && swiftc -o hider hider.swift || exit 1
open -a "Google Chrome" --args --no-first-run about:blank & sleep 12
for k in cancel alert sheet hung; do
  a="$w/$k.app/Contents"; mkdir -p "$a/MacOS"; cp essay "$a/MacOS/$k"
  /usr/libexec/PlistBuddy -c "Add :CFBundleIdentifier string org.example.$k" -c "Add :CFBundleExecutable string $k" -c "Add :CFBundlePackageType string APPL" -c "Add :CFBundleName string $k" "$a/Info.plist" >/dev/null
  codesign -s - "$w/$k.app" 2>/dev/null
  open "$w/$k.app"; sleep 4; ./hider "org.example.$k"
done
type_() { osascript -e "tell application \"System Events\" to $1" && sleep 1; }
open -a TextEdit; sleep 5; type_ 'keystroke "n" using command down'; type_ 'keystroke "my essay"'
screencapture -x "$OLDPWD/dist-textedit.png"; ./hider com.apple.TextEdit
# As in test-app.sh: made with an Apple event, which waits for permission.
open -a TextEdit; (osascript -e 'tell application "TextEdit" to make new document with properties {text:"my essay"}' & sleep 15); ./hider com.apple.TextEdit
echo done
