//go:build linux

package linux

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/manderson20/classguard/pc-app/internal"
	"github.com/manderson20/classguard/pc-app/internal/service"
)

const (
	// DataFolder holds the keys and what hasn't been sent yet. Only root can open it.
	DataFolder  = "/var/lib/classguard"
	programPath = "/opt/classguard/classguard"
	unitPath    = "/etc/systemd/system/classguard.service"
	unit        = `[Unit]
Description=ClassGuard
Documentation=https://github.com/manderson20/classguard
After=network-online.target systemd-logind.service
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
ExecStart=` + programPath + ` service
Restart=always
RestartSec=1
StateDirectory=classguard
StateDirectoryMode=0700

[Install]
WantedBy=multi-user.target
`
)

func systemctl(args ...string) error {
	if out, err := exec.Command("systemctl", args...).CombinedOutput(); err != nil {
		return fmt.Errorf("systemctl %s: %s", strings.Join(args, " "), strings.TrimSpace(string(out)))
	}
	return nil
}

// Install puts this program in its place and starts it, or updates what is there.
func Install(config service.Config) (string, error) {
	if err := config.Check(); err != nil {
		return "", err
	}
	if _, err := exec.LookPath("systemctl"); err != nil {
		return "", fmt.Errorf("this Linux doesn't use systemd, which ClassGuard needs")
	}
	before, _ := service.LoadConfig(DataFolder)
	if out, err := exec.Command(programPath, "version").Output(); err == nil && before == config &&
		strings.TrimSpace(string(out)) == internal.Version && systemctl("is-active", "--quiet", "classguard") == nil {
		return "ClassGuard " + internal.Version + " is already installed.", nil
	}
	own, err := os.Executable()
	if err != nil {
		return "", err
	}
	program, err := os.ReadFile(own)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(DataFolder, 0o700); err != nil {
		return "", err
	}
	if err := os.Chmod(DataFolder, 0o700); err != nil {
		return "", err
	}
	if err := service.SaveConfig(DataFolder, config); err != nil {
		return "", err
	}
	if err := os.MkdirAll(filepath.Dir(programPath), 0o755); err != nil {
		return "", err
	}
	// The old one may be running, so it is replaced instead of changed.
	if err := os.WriteFile(programPath+".new", program, 0o755); err != nil {
		return "", err
	}
	if err := os.Rename(programPath+".new", programPath); err != nil {
		return "", err
	}
	if err := os.WriteFile(unitPath, []byte(unit), 0o644); err != nil {
		return "", err
	}
	for _, args := range [][]string{{"daemon-reload"}, {"enable", "classguard"}, {"restart", "classguard"}} {
		if err := systemctl(args...); err != nil {
			return "", err
		}
	}
	time.Sleep(2 * time.Second)
	if err := systemctl("is-active", "classguard"); err != nil {
		return "", fmt.Errorf("it was installed but didn't start. Look at: journalctl -u classguard")
	}
	return "ClassGuard " + internal.Version + " is installed.", nil
}

func Uninstall() error {
	_ = systemctl("disable", "--now", "classguard")
	for _, path := range []string{unitPath, filepath.Dir(programPath), DataFolder} {
		if err := os.RemoveAll(path); err != nil {
			return err
		}
	}
	return systemctl("daemon-reload")
}
