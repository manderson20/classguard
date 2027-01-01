#!/bin/bash
# Removes the ClassGuard Mac app. Run with sudo, or as an MDM command.
set -u
[ "$(id -u)" -eq 0 ] || { echo "Run this with sudo."; exit 1; }
label=org.classguard.mac.agent
# First, because it brings the app back.
launchctl bootout system/org.classguard.mac.updater 2>/dev/null
uid=$(stat -f %u /dev/console)
[ "$uid" -ge 500 ] && launchctl bootout "gui/$uid/$label" 2>/dev/null
# Unloads the site filter. Without the profile, macOS asks an administrator.
if [ "$uid" -ge 500 ] && systemextensionsctl list 2>/dev/null | grep -q "org.classguard.mac.filter.*activated"; then
  launchctl asuser "$uid" sudo -u "#$uid" /usr/bin/perl -e 'alarm 120; exec @ARGV' \
    /Applications/ClassGuard.app/Contents/MacOS/ClassGuardMac --remove-filter
fi
rm -f "/Library/LaunchAgents/$label.plist"
rm -f /Library/LaunchDaemons/org.classguard.mac.updater.plist
rm -rf /Library/ClassGuard
rm -rf /Applications/ClassGuard.app
rm -f /Library/Preferences/org.classguard.mac.plist
pkgutil --forget org.classguard.mac.pkg >/dev/null 2>&1
echo "ClassGuard for Mac removed. Remove its profile in your MDM too."
