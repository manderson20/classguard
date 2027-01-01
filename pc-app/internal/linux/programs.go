//go:build linux

package linux

import (
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"

	"github.com/manderson20/classguard/pc-app/internal/core"
)

// isProtected says whether only an administrator can change this program.
func isProtected(path string) bool {
	info, err := os.Stat(path)
	if err != nil {
		// Inside a sandbox such as Flatpak's, or replaced by an update.
		return strings.HasPrefix(path, "/usr/") || strings.HasPrefix(path, "/app/")
	}
	s, ok := info.Sys().(*syscall.Stat_t)
	return ok && s.Uid == 0 && info.Mode().Perm()&0o022 == 0
}

// Programs that run others. What they run is told by its window.
var runners = []string{"python", "java", "electron", "node", "perl", "ruby", "bash", "sh", "dash", "wine", "mono", "gjs"}

func isRunner(id string) bool {
	return slices.ContainsFunc(runners, func(r string) bool { return strings.HasPrefix(id, r) })
}

// programID is the name of a program's file, in lower case.
func programID(path string) string {
	path = strings.TrimSuffix(path, " (deleted)")
	id := strings.ToLower(filepath.Base(path))
	switch {
	case id == "chrome" && strings.Contains(path, "chromium"):
		id = "chromium"
	case !core.CanBlock(id) && !isProtected(path):
		// A student's own "systemd" isn't the one that Linux needs.
		id = strings.ToLower(filepath.Base(filepath.Dir(path))) + "/" + id
	}
	return id
}

type process struct {
	pid int
	id  string
}

// processes of one person.
func processes(uid uint32) (list []process) {
	folders, _ := os.ReadDir("/proc")
	for _, f := range folders {
		pid, err := strconv.Atoi(f.Name())
		if err != nil {
			continue
		}
		info, err := f.Info()
		if err != nil {
			continue
		}
		if s, ok := info.Sys().(*syscall.Stat_t); !ok || s.Uid != uid {
			continue
		}
		if path, err := os.Readlink(filepath.Join("/proc", f.Name(), "exe")); err == nil {
			list = append(list, process{pid, programID(path)})
		}
	}
	return
}

// desktopNames are the names that people know programs by.
type desktopNames map[string]string

func readDesktopNames() desktopNames {
	names := desktopNames{}
	for _, folder := range []string{
		"/usr/share/applications", "/usr/local/share/applications", "/var/lib/flatpak/exports/share/applications", "/var/lib/snapd/desktop/applications",
	} {
		files, _ := filepath.Glob(folder + "/*.desktop")
		for _, file := range files {
			data, _ := os.ReadFile(file)
			main, _, _ := strings.Cut(string(data), "\n[Desktop Action")
			name, command, class := "", "", ""
			for l := range strings.Lines(main) {
				key, value, _ := strings.Cut(strings.TrimSpace(l), "=")
				switch key {
				case "Name":
					name = value
				case "Exec":
					command = value
				case "StartupWMClass":
					class = value
				case "NoDisplay":
					if value == "true" {
						name = ""
					}
				}
			}
			if name == "" {
				continue
			}
			ids := []string{class, strings.TrimSuffix(filepath.Base(file), ".desktop")}
			if fields := strings.Fields(command); len(fields) > 0 {
				program := strings.Trim(fields[0], `"`)
				ids = append(ids, filepath.Base(program))
				// /usr/bin/google-chrome-stable is a link to what really runs.
				if !strings.HasPrefix(program, "/") {
					program = "/usr/bin/" + program
				}
				if real, err := filepath.EvalSymlinks(program); err == nil {
					ids = append(ids, filepath.Base(real))
				}
			}
			for _, id := range ids {
				id = strings.ToLower(id)
				if id != "" && !isRunner(id) && id != "env" && id != "flatpak" && id != "snap" && names[id] == "" {
					names[id] = name
				}
			}
		}
	}
	return names
}

// of picks a name for a program, and for its kind of window if it has one.
func (n desktopNames) of(id, class string) string {
	for _, key := range []string{strings.ToLower(class), id} {
		if name := n[key]; name != "" {
			return name
		}
	}
	switch id {
	case "chrome":
		return "Google Chrome"
	case "chromium":
		return "Chromium"
	case "msedge":
		return "Microsoft Edge"
	}
	if class != "" {
		return class
	}
	return id
}

// soundIsPlaying is how ClassGuard knows that a video or a call is on. Linux has
// no single place where apps say that they keep the display on.
func soundIsPlaying() bool {
	files, _ := filepath.Glob("/proc/asound/card*/pcm*p/sub*/status")
	return slices.ContainsFunc(files, func(f string) bool { return strings.Contains(line(f), "state: RUNNING") })
}
