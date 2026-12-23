#!/bin/bash
# Removes the ClassGuard Mac test app. Run with sudo, or as a Mosyle command.
set -u
[ "$(id -u)" -eq 0 ] || { echo "Run this with sudo."; exit 1; }
label=org.classguard.mac.agent
uid=$(stat -f %u /dev/console)
[ "$uid" -ge 500 ] && launchctl bootout "gui/$uid/$label" 2>/dev/null
rm -f "/Library/LaunchAgents/$label.plist"
rm -rf /Applications/ClassGuard.app
pkgutil --forget org.classguard.mac.pkg >/dev/null 2>&1
echo "ClassGuard Mac test app removed. Remove its profile in Mosyle too."
