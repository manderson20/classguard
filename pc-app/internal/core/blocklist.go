package core

import (
	"slices"
	"strings"
)

// Chrome is never closed by "Chrome only", and without it nothing is, because a
// student would have no browser left.
var chrome = []string{"chrome.exe", "chrome", "google-chrome"}

// Closing these would break the PC, sign the student out or take away
// accessibility tools. The server has the same list (macControl.js).
var neverBlock = []string{
	// Windows
	"classguard.exe", "explorer.exe", "dwm.exe", "winlogon.exe", "csrss.exe", "lsass.exe", "services.exe", "svchost.exe",
	"smss.exe", "wininit.exe", "logonui.exe", "sihost.exe", "taskhostw.exe", "fontdrvhost.exe", "ctfmon.exe", "conhost.exe",
	"shellexperiencehost.exe", "startmenuexperiencehost.exe", "searchhost.exe", "textinputhost.exe", "runtimebroker.exe",
	"applicationframehost.exe", "lockapp.exe", "systemsettings.exe", "taskmgr.exe", "userinit.exe", "rdpclip.exe",
	"msedgewebview2.exe", "narrator.exe", "magnify.exe", "osk.exe", "tabtip.exe", "voiceaccess.exe",
	"safeexambrowser.exe", "safeexambrowser.client.exe", "pickerhost.exe", "consent.exe", "credentialuibroker.exe",
	// Linux
	"classguard", "systemd", "xorg", "xwayland", "dbus-daemon", "dbus-broker", "pipewire", "wireplumber", "pulseaudio",
	"gnome-shell", "gnome-session-binary", "gnome-control-center", "gsd-xsettings", "cinnamon", "cinnamon-session", "nemo-desktop",
	"plasmashell", "kwin_x11", "ksmserver", "systemsettings", "mate-session", "mate-panel", "marco", "caja",
	"xfce4-session", "xfce4-panel", "xfwm4", "xfdesktop", "xfsettingsd", "lxqt-session", "lxqt-panel", "pcmanfm-qt", "openbox", "muffin",
	"lightdm", "gdm-x-session", "sddm", "ibus-daemon", "fcitx5", "orca", "onboard", "at-spi-bus-launcher", "at-spi2-registryd", "speech-dispatcher",
	"xdg-desktop-portal-gtk", "xdg-desktop-portal-gnome", "xdg-desktop-portal-kde", "zenity", "nm-applet", "polkit-gnome-authentication-agent-1",
	"bash", "sh", "dash", "zsh", "python3", "sudo", "su",
}

var otherBrowsers = []string{
	"msedge.exe", "firefox.exe", "brave.exe", "opera.exe", "opera_gx.exe", "vivaldi.exe", "iexplore.exe", "chromium.exe", "duckduckgo.exe",
	"tor.exe", "librewolf.exe", "waterfox.exe", "zen.exe", "arc.exe", "comet.exe", "atlas.exe", "palemoon.exe", "floorp.exe",
	"firefox", "firefox-bin", "firefox-esr", "chromium", "chromium-browser", "brave", "brave-browser", "opera", "vivaldi-bin", "msedge", "epiphany",
	"falkon", "konqueror", "midori", "librewolf", "waterfox", "zen", "zen-bin", "floorp", "palemoon", "qutebrowser", "gnome-web",
}

// CanBlock says whether an app may be closed at all.
func CanBlock(id string) bool { return !slices.Contains(neverBlock, strings.ToLower(id)) }

// IsChrome says whether this is Google Chrome.
func IsChrome(id string) bool { return slices.Contains(chrome, strings.ToLower(id)) }

// IsOtherBrowser knows the common browsers. Windows and Linux have no way to ask
// what every open program is for.
func IsOtherBrowser(ids ...string) bool {
	return slices.ContainsFunc(ids, func(id string) bool { return slices.Contains(otherBrowsers, strings.ToLower(id)) })
}

// ClosesInTest says whether a program closes during a lockdown test. id is its
// file, original the name it was built with, so that renaming another app to
// Chrome doesn't help.
func ClosesInTest(allowed []string, id, original string) bool {
	id, original = strings.ToLower(id), strings.ToLower(original)
	if IsChrome(id) && (original == "" || IsChrome(original)) || !CanBlock(id) || original != "" && !CanBlock(original) {
		return false
	}
	return !slices.ContainsFunc(allowed, func(a string) bool { return strings.EqualFold(a, id) })
}

// IsBlocked takes the names one program goes by: its file, and the name it was
// built with, which stays the same when a student renames the file.
func IsBlocked(blocked []string, ids ...string) bool {
	for _, id := range ids {
		if id != "" && !CanBlock(id) {
			return false
		}
	}
	return slices.ContainsFunc(ids, func(id string) bool { return slices.Contains(blocked, strings.ToLower(id)) })
}
