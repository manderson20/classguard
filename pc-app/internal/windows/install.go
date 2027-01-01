//go:build windows

package windows

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"

	"github.com/manderson20/classguard/pc-app/internal"
	"github.com/manderson20/classguard/pc-app/internal/service"
)

const (
	serviceName  = "ClassGuard"
	uninstallKey = `SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\ClassGuard`
)

func folder(id *windows.KNOWNFOLDERID) string {
	path, err := windows.KnownFolderPath(id, 0)
	if err != nil {
		log.Fatal(err)
	}
	return filepath.Join(path, "ClassGuard")
}

// DataFolder holds the keys and what hasn't been sent yet. Only administrators
// can open it.
func DataFolder() string { return folder(windows.FOLDERID_ProgramData) }

func programPath() string {
	return filepath.Join(folder(windows.FOLDERID_ProgramFiles), "classguard.exe")
}

func IsElevated() bool { return windows.GetCurrentProcessToken().IsElevated() }

// Elevate starts this program again, after Windows has asked for an administrator.
func Elevate(args []string) error {
	path, err := os.Executable()
	if err != nil {
		return err
	}
	verb, file := windows.StringToUTF16Ptr("runas"), windows.StringToUTF16Ptr(path)
	return windows.ShellExecute(0, verb, file, windows.StringToUTF16Ptr(windows.ComposeCommandLine(args)), nil, swShow)
}

// Ask shows a question or, without one, a message. It says whether the answer was yes.
func Ask(text string, question, problem bool) bool {
	flags := uint32(windows.MB_OK | windows.MB_ICONINFORMATION)
	if question {
		flags = windows.MB_OKCANCEL | windows.MB_ICONQUESTION
	}
	if problem {
		flags = windows.MB_OK | windows.MB_ICONERROR
	}
	answer, _ := windows.MessageBox(0, windows.StringToUTF16Ptr(text), windows.StringToUTF16Ptr("ClassGuard"), flags|windows.MB_SETFOREGROUND)
	return answer == 1
}

// UseConsole lets commands answer in the window they were typed in. ClassGuard
// has no console of its own, so that none flashes up.
func UseConsole() {
	if stdout, err := windows.GetStdHandle(windows.STD_OUTPUT_HANDLE); err == nil && stdout != 0 {
		return
	}
	if ok, _, _ := procAttachConsole.Call(^uintptr(0)); ok != 0 {
		if out, err := os.OpenFile("CONOUT$", os.O_WRONLY, 0); err == nil {
			os.Stdout, os.Stderr = out, out
			log.SetOutput(out)
		}
	}
}

// makeDataFolder makes it so that only administrators can open it. Anyone may
// make folders in ProgramData, so one that a student made first is thrown away.
func makeDataFolder(path string) error {
	const access = "O:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)"
	wanted, err := windows.SecurityDescriptorFromString(access)
	if err != nil {
		return err
	}
	if now, err := windows.GetNamedSecurityInfo(path, windows.SE_FILE_OBJECT, windows.OWNER_SECURITY_INFORMATION); err == nil {
		owner, _, err := now.Owner()
		if err != nil || !owner.IsWellKnown(windows.WinBuiltinAdministratorsSid) && !owner.IsWellKnown(windows.WinLocalSystemSid) {
			if err := os.RemoveAll(path); err != nil {
				return err
			}
		}
	}
	attributes := windows.SecurityAttributes{SecurityDescriptor: wanted}
	attributes.Length = uint32(unsafe.Sizeof(attributes))
	err = windows.CreateDirectory(windows.StringToUTF16Ptr(path), &attributes)
	if errors.Is(err, windows.ERROR_ALREADY_EXISTS) {
		owner, _, _ := wanted.Owner()
		list, _, listErr := wanted.DACL()
		if listErr != nil {
			return listErr
		}
		return windows.SetNamedSecurityInfo(path, windows.SE_FILE_OBJECT,
			windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION, owner, nil, list, nil)
	}
	return err
}

// Install puts this program in its place and starts it, or updates what is there.
// It says what it did.
func Install(config service.Config, program []byte) (string, error) {
	if err := config.Check(); err != nil {
		return "", err
	}
	data, path := DataFolder(), programPath()
	before, _ := service.LoadConfig(data)
	installed := ""
	if out, err := exec.Command(path, "version").Output(); err == nil {
		installed = strings.TrimSpace(string(out))
	}
	manager, err := mgr.Connect()
	if err != nil {
		return "", err
	}
	defer manager.Disconnect()
	s, err := manager.OpenService(serviceName)
	known := err == nil
	if known {
		defer s.Close()
		if status, err := s.Query(); err == nil && status.State == svc.Running && before == config && installed == internal.Version {
			return "ClassGuard " + installed + " is already installed.", nil
		}
		if err := stop(s); err != nil {
			return "", err
		}
	}
	if err := makeDataFolder(data); err != nil {
		return "", fmt.Errorf("making %s: %w", data, err)
	}
	if err := service.SaveConfig(data, config); err != nil {
		return "", err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return "", err
	}
	// The agent may need a moment to end.
	for try := 0; ; try++ {
		if err = os.WriteFile(path, program, 0o755); err == nil {
			break
		}
		if try == 20 {
			return "", err
		}
		time.Sleep(500 * time.Millisecond)
	}
	if !known {
		s, err = manager.CreateService(serviceName, path, mgr.Config{
			DisplayName: "ClassGuard", Description: "Lets teachers see and lock this PC's screen during class, and counts app use for the school.",
			StartType: mgr.StartAutomatic, ErrorControl: mgr.ErrorNormal,
		}, "service")
		if err != nil {
			return "", err
		}
		defer s.Close()
	}
	// It comes back by itself, also after an update.
	again := mgr.RecoveryAction{Type: mgr.ServiceRestart, Delay: time.Second}
	if err := s.SetRecoveryActions([]mgr.RecoveryAction{again, again, again}, 60); err != nil {
		return "", err
	}
	if err := s.SetRecoveryActionsOnNonCrashFailures(true); err != nil {
		return "", err
	}
	if err := register(path); err != nil {
		return "", err
	}
	if err := s.Start(); err != nil {
		return "", err
	}
	time.Sleep(2 * time.Second)
	if status, err := s.Query(); err != nil || status.State != svc.Running {
		return "", fmt.Errorf("it was installed but didn't start. %s says why", filepath.Join(data, "classguard.log"))
	}
	return "ClassGuard " + internal.Version + " is installed.", nil
}

func stop(s *mgr.Service) error {
	_, _ = s.Control(svc.Stop)
	for range 60 {
		status, err := s.Query()
		if err != nil {
			return err
		}
		if status.State == svc.Stopped {
			return nil
		}
		time.Sleep(500 * time.Millisecond)
	}
	return errors.New("the ClassGuard service doesn't stop")
}

// register lists ClassGuard with the installed apps of Windows.
func register(path string) error {
	key, _, err := registry.CreateKey(registry.LOCAL_MACHINE, uninstallKey, registry.SET_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return err
	}
	defer key.Close()
	for name, value := range map[string]string{
		"DisplayName": "ClassGuard", "DisplayIcon": path, "Publisher": "ClassGuard",
		"UninstallString": `"` + path + `" uninstall`, "QuietUninstallString": `"` + path + `" uninstall /quiet`,
	} {
		if err := key.SetStringValue(name, value); err != nil {
			return err
		}
	}
	for _, name := range []string{"NoModify", "NoRepair"} {
		if err := key.SetDWordValue(name, 1); err != nil {
			return err
		}
	}
	return nil
}

func Uninstall() error {
	manager, err := mgr.Connect()
	if err != nil {
		return err
	}
	defer manager.Disconnect()
	if s, err := manager.OpenService(serviceName); err == nil {
		defer s.Close()
		if err := stop(s); err != nil {
			return err
		}
		if err := s.Delete(); err != nil {
			return err
		}
	}
	_ = registry.DeleteKey(registry.LOCAL_MACHINE, uninstallKey)
	if err := os.RemoveAll(DataFolder()); err != nil {
		return err
	}
	// Windows can't delete a program while it runs, which this one does.
	path := programPath()
	if own, err := os.Executable(); err == nil && strings.EqualFold(own, path) {
		moved := filepath.Join(filepath.Dir(filepath.Dir(path)), fmt.Sprintf("ClassGuard-removed-%d.tmp", os.Getpid()))
		if os.Rename(path, moved) == nil {
			_ = windows.MoveFileEx(windows.StringToUTF16Ptr(moved), nil, windows.MOVEFILE_DELAY_UNTIL_REBOOT)
		}
	}
	return os.RemoveAll(filepath.Dir(path))
}

// ---- As a service ----

type handler struct{ failed error }

// RunService is how Windows starts ClassGuard.
func RunService() error {
	h := &handler{}
	if err := svc.Run(serviceName, h); err != nil {
		return err
	}
	return h.failed
}

func (h *handler) Execute(_ []string, requests <-chan svc.ChangeRequest, status chan<- svc.Status) (bool, uint32) {
	const accepts = svc.AcceptStop | svc.AcceptShutdown | svc.AcceptSessionChange
	status <- svc.Status{State: svc.StartPending}
	host := NewHost()
	s, err := service.New(host, DataFolder())
	if err != nil {
		log.Print(err)
		h.failed = err
		return true, 1
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- s.Run(ctx) }()
	status <- svc.Status{State: svc.Running, Accepts: accepts}
	for {
		select {
		case err := <-done:
			h.failed = err
			if err != nil {
				log.Print(err)
				// Windows starts it again when it stops with a problem.
				return true, 2
			}
			return false, 0
		case r := <-requests:
			switch r.Cmd {
			case svc.Interrogate:
				status <- r.CurrentStatus
			case svc.SessionChange:
				host.sessionsChanged()
			case svc.Stop, svc.Shutdown:
				status <- svc.Status{State: svc.StopPending, WaitHint: 10_000}
				cancel()
			}
		}
	}
}
