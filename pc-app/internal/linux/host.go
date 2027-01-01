//go:build linux

// Package linux is everything that only Linux needs.
package linux

import (
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/manderson20/classguard/pc-app/internal/service"
)

// Host is this PC, as the service sees it.
type Host struct {
	last    *service.Session
	lastID  string
	askedAt time.Time
}

func (h *Host) Changed() <-chan struct{} { return nil }

func (h *Host) Name() string {
	name, _ := os.Hostname()
	return name
}

func line(path string) string {
	data, _ := os.ReadFile(path)
	return strings.TrimSpace(string(data))
}

func (h *Host) Serial() string {
	const dmi = "/sys/class/dmi/id/"
	serial := line(dmi + "product_serial")
	if serial == "" {
		// Small boards such as a Raspberry Pi.
		serial = strings.Trim(line("/sys/firmware/devicetree/base/serial-number"), "\x00")
	}
	return service.Serial(serial, line(dmi+"product_uuid"), line("/etc/machine-id"))
}

func (h *Host) System() (kind, version string) {
	for l := range strings.Lines(line("/etc/os-release")) {
		if name, ok := strings.CutPrefix(strings.TrimSpace(l), "PRETTY_NAME="); ok {
			return "linux", strings.Trim(name, `"'`)
		}
	}
	return "linux", "Linux"
}

func (h *Host) Uptime() time.Duration {
	seconds, _, _ := strings.Cut(line("/proc/uptime"), " ")
	s, _ := strconv.ParseFloat(seconds, 64)
	return time.Duration(s * float64(time.Second))
}

// show asks systemd's sign-in service about a seat or a session.
func show(what, id string, names ...string) map[string]string {
	args := []string{what, id}
	for _, name := range names {
		args = append(args, "-p", name)
	}
	out, err := exec.Command("loginctl", args...).Output()
	if err != nil {
		return nil
	}
	values := map[string]string{}
	for l := range strings.Lines(string(out)) {
		name, value, _ := strings.Cut(strings.TrimSpace(l), "=")
		values[name] = value
	}
	return values
}

func (h *Host) Session() *service.Session {
	id := show("show-seat", "seat0", "ActiveSession")["ActiveSession"]
	if id == "" {
		h.last, h.lastID = nil, ""
		return nil
	}
	if id == h.lastID && time.Since(h.askedAt) < time.Minute {
		return h.last
	}
	h.last, h.lastID, h.askedAt = nil, id, time.Now()
	s := show("show-session", id, "Name", "Class", "Type")
	// Not the sign-in screen itself.
	if s["Name"] == "" || !strings.HasPrefix(s["Class"], "user") {
		return nil
	}
	session := &service.Session{ID: id, User: s["Name"], Administrator: isAdministrator(s["Name"])}
	if strings.Contains(s["Name"], "@") {
		session.Email = s["Name"]
	}
	switch s["Type"] {
	case "x11":
	case "wayland":
		// Wayland lets no program see the screen or cover it, on purpose.
		session.Problem = "This PC uses Wayland, which lets no app lock or show the screen. Use a desktop with X11, such as Linux Mint or Xfce."
	default:
		return nil // a text console
	}
	h.last = session
	return session
}

func isAdministrator(user string) bool {
	out, err := exec.Command("id", "-Gn", "--", user).Output()
	if err != nil {
		return true
	}
	groups := strings.Fields(string(out))
	return slices.ContainsFunc([]string{"root", "sudo", "wheel", "admin"}, func(g string) bool { return slices.Contains(groups, g) })
}

// display finds the screen of a session, and the file with its password. Both
// come from the system, because a student could point to a screen of their own.
func display(session string) (name, authority string, err error) {
	name = show("show-session", session, "Display")["Display"]
	files, _ := filepath.Glob("/proc/[0-9]*/cmdline")
	for _, file := range files {
		data, _ := os.ReadFile(file)
		args := strings.Split(string(data), "\x00")
		exe, err := os.Readlink(filepath.Join(filepath.Dir(file), "exe"))
		if err != nil || !slices.Contains([]string{"Xorg", "X", "Xvfb"}, filepath.Base(exe)) || !isProtected(exe) {
			continue
		}
		number, auth := "", ""
		for i, arg := range args {
			if strings.HasPrefix(arg, ":") {
				number = arg
			}
			if arg == "-auth" && i+1 < len(args) {
				auth = args[i+1]
			}
		}
		if auth == "" || name != "" && number != "" && number != name {
			continue
		}
		if name == "" {
			name = number
		}
		authority = auth
		if number != "" && number == name {
			break
		}
	}
	if name == "" {
		name = ":0"
	}
	if authority == "" {
		return "", "", fmt.Errorf("no X server for %s", name)
	}
	return name, authority, nil
}

type agentProcess struct {
	io.Reader
	io.WriteCloser
	command *exec.Cmd
}

func (a *agentProcess) Close() error {
	// It takes the lock screen away by itself when nobody talks to it any more.
	a.WriteCloser.Close()
	timer := time.AfterFunc(3*time.Second, func() { _ = a.command.Process.Kill() })
	defer timer.Stop()
	return a.command.Wait()
}

// StartAgent runs this program again on that person's screen. It runs as root,
// so a student can't end it.
func (h *Host) StartAgent(session *service.Session) (io.ReadWriteCloser, error) {
	name, authority, err := display(session.ID)
	if err != nil {
		return nil, err
	}
	path, err := os.Executable()
	if err != nil {
		return nil, err
	}
	command := exec.Command(path, "agent", session.ID, session.User)
	command.Env = []string{"DISPLAY=" + name, "XAUTHORITY=" + authority, "PATH=/usr/sbin:/usr/bin:/sbin:/bin", "LANG=C.UTF-8"}
	command.Stderr = log.Writer()
	command.SysProcAttr = &syscall.SysProcAttr{Pdeathsig: syscall.SIGTERM}
	in, err := command.StdinPipe()
	if err != nil {
		return nil, err
	}
	out, err := command.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := command.Start(); err != nil {
		return nil, err
	}
	return &agentProcess{out, in, command}, nil
}
