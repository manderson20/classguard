#!/bin/bash
# Removes the ClassGuard Mac app. Run with sudo, or as an MDM command.
set -u
[ "$(id -u)" -eq 0 ] || { echo "Run this with sudo."; exit 1; }
label=org.classguard.mac.agent
uid=$(stat -f %u /dev/console)
[ "$uid" -ge 500 ] && launchctl bootout "gui/$uid/$label" 2>/dev/null
rm -f "/Library/LaunchAgents/$label.plist"
launchctl bootout system/org.classguard.mac.updater 2>/dev/null
rm -f /Library/LaunchDaemons/org.classguard.mac.updater.plist
rm -rf /Library/ClassGuard
rm -rf /Applications/ClassGuard.app
rm -f /Library/Preferences/org.classguard.mac.plist
pkgutil --forget org.classguard.mac.pkg >/dev/null 2>&1
echo "ClassGuard for Mac removed. Remove its profile in your MDM too."
