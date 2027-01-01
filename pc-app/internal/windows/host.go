//go:build windows

package windows

import (
	"encoding/binary"
	"fmt"
	"io"
	"log"
	"os"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"github.com/manderson20/classguard/pc-app/internal/service"
)

// Host is this PC, as the service sees it.
type Host struct {
	changed chan struct{}
	// What is known about the last person, because asking a domain takes a while.
	last    service.Session
	lastSID string
	askedAt time.Time
}

func NewHost() *Host { return &Host{changed: make(chan struct{}, 1)} }

func (h *Host) Changed() <-chan struct{} { return h.changed }

func (h *Host) sessionsChanged() {
	select {
	case h.changed <- struct{}{}:
	default:
	}
}

func (h *Host) Name() string {
	name, _ := os.Hostname()
	return name
}

func (h *Host) Uptime() time.Duration {
	ms, _, _ := procGetTickCount64.Call()
	return time.Duration(ms) * time.Millisecond
}

func regString(key registry.Key, path, name string) string {
	k, err := registry.OpenKey(key, path, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return ""
	}
	defer k.Close()
	value, _, _ := k.GetStringValue(name)
	return value
}

func (h *Host) System() (kind, version string) {
	const path = `SOFTWARE\Microsoft\Windows NT\CurrentVersion`
	v := windows.RtlGetVersion()
	name := regString(registry.LOCAL_MACHINE, path, "ProductName")
	// Windows 11 still calls itself 10 here.
	if v.BuildNumber >= 22000 {
		name = strings.Replace(name, "Windows 10", "Windows 11", 1)
	}
	return "windows", strings.TrimSpace(fmt.Sprintf("%s %s", name, regString(registry.LOCAL_MACHINE, path, "DisplayVersion")))
}

// Serial reads the PC's own description of itself (SMBIOS, type 1).
func (h *Host) Serial() string {
	serial, uuid := "", ""
	const provider = 0x52534D42 // RSMB
	size, _, _ := procGetFirmwareTable.Call(provider, 0, 0, 0)
	if size > 8 {
		table := make([]byte, size)
		procGetFirmwareTable.Call(provider, 0, uintptr(unsafe.Pointer(&table[0])), size)
		serial, uuid = parseSMBIOS(table[8:])
	}
	return service.Serial(serial, uuid, regString(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Cryptography`, "MachineGuid"))
}

func parseSMBIOS(table []byte) (serial, uuid string) {
	for len(table) >= 4 {
		kind, size := table[0], int(table[1])
		if size < 4 || size > len(table) {
			return
		}
		head, rest := table[:size], table[size:]
		// The texts come after it, and end with an empty one.
		end := strings.Index(string(rest), "\x00\x00")
		if end < 0 {
			return
		}
		texts := strings.Split(string(rest[:end]), "\x00")
		if kind == 1 && size >= 0x19 {
			if n := int(head[7]); n > 0 && n <= len(texts) {
				serial = texts[n-1]
			}
			id := head[8:24]
			uuid = fmt.Sprintf("%08x%04x%04x%x", binary.LittleEndian.Uint32(id), binary.LittleEndian.Uint16(id[4:]), binary.LittleEndian.Uint16(id[6:]), id[8:])
			return
		}
		table = rest[end+2:]
	}
	return
}

// Session is whoever has the screen: at the PC itself, or else from afar.
func (h *Host) Session() *service.Session {
	var list *windows.WTS_SESSION_INFO
	var count uint32
	if err := windows.WTSEnumerateSessions(0, 0, 1, &list, &count); err != nil {
		return nil
	}
	defer windows.WTSFreeMemory(uintptr(unsafe.Pointer(list)))
	console := windows.WTSGetActiveConsoleSessionId()
	// Normally there is one. Windows Server can have more, and then a student
	// comes before an administrator.
	active, best := uint32(0), 0
	for _, s := range unsafe.Slice(list, count) {
		if s.State != windows.WTSActive {
			continue
		}
		var token windows.Token
		if windows.WTSQueryUserToken(s.SessionID, &token) != nil {
			continue // nobody has signed in yet
		}
		rank := 1
		if !isAdministrator(token) {
			rank += 2
		}
		if s.SessionID == console {
			rank++
		}
		token.Close()
		if rank > best {
			active, best = s.SessionID, rank
		}
	}
	if best == 0 {
		return nil
	}
	var token windows.Token
	if windows.WTSQueryUserToken(active, &token) != nil {
		return nil
	}
	defer token.Close()
	user, err := token.GetTokenUser()
	if err != nil {
		return nil
	}
	sid, id := user.User.Sid.String(), fmt.Sprint(active)
	// A PC can be online later than the person, so an unknown address is asked again.
	if h.lastSID == sid && h.last.ID == id && (h.last.Email != "" || time.Since(h.askedAt) < 5*time.Minute) {
		session := h.last
		return &session
	}
	name, domain, _, err := user.User.Sid.LookupAccount("")
	if err != nil {
		name = sid
	}
	if computer := h.Name(); domain != "" && !strings.EqualFold(domain, computer) {
		name = domain + `\` + name
	}
	h.last = service.Session{ID: id, User: name, Email: emailOf(token, sid), Administrator: isAdministrator(token)}
	h.lastSID, h.askedAt = sid, time.Now()
	session := h.last
	return &session
}

// emailOf finds the address that someone signed in to Windows with.
func emailOf(token windows.Token, sid string) string {
	// Google's own sign-in for Windows (GCPW).
	if email := regString(registry.LOCAL_MACHINE, `SOFTWARE\Google\GCPW\Users\`+sid, "email"); strings.Contains(email, "@") {
		return email
	}
	// A Windows domain or Microsoft Entra.
	answer := make(chan string, 1)
	onOwnThread(func() {
		defer close(answer)
		if ok, _, _ := procImpersonate.Call(uintptr(token)); ok == 0 {
			return
		}
		defer windows.RevertToSelf()
		var name [512]uint16
		n := uint32(len(name))
		const userPrincipal = 8
		if ok, _, _ := procGetUserNameEx.Call(userPrincipal, uintptr(unsafe.Pointer(&name[0])), uintptr(unsafe.Pointer(&n))); ok&0xFF != 0 {
			answer <- windows.UTF16ToString(name[:])
		}
	})
	return <-answer
}

// isAdministrator is also true while Windows keeps those rights back until the
// person confirms something.
func isAdministrator(token windows.Token) bool {
	administrators, err := windows.CreateWellKnownSid(windows.WinBuiltinAdministratorsSid)
	if err != nil {
		return true
	}
	groups, err := token.GetTokenGroups()
	if err != nil {
		return true
	}
	for _, g := range groups.AllGroups() {
		if g.Sid.Equals(administrators) {
			return true
		}
	}
	return false
}

// agentProcess is the running agent. Closing it ends it.
type agentProcess struct {
	process windows.Handle
	in, out *os.File
}

func (a *agentProcess) Read(p []byte) (int, error)  { return a.out.Read(p) }
func (a *agentProcess) Write(p []byte) (int, error) { return a.in.Write(p) }

func (a *agentProcess) Close() error {
	// It takes the lock screen away by itself when nobody talks to it any more.
	a.in.Close()
	if event, _ := windows.WaitForSingleObject(a.process, 3000); event != windows.WAIT_OBJECT_0 {
		_ = windows.TerminateProcess(a.process, 1)
	}
	a.out.Close()
	return windows.CloseHandle(a.process)
}

// StartAgent runs this program again on that person's screen. It runs as
// Windows itself (without its special rights), so a student can't end it or
// reach into it.
func (h *Host) StartAgent(session *service.Session) (io.ReadWriteCloser, error) {
	var id uint32
	if _, err := fmt.Sscan(session.ID, &id); err != nil {
		return nil, err
	}
	var own, token, limited windows.Token
	if err := windows.OpenProcessToken(windows.CurrentProcess(), windows.TOKEN_ALL_ACCESS, &own); err != nil {
		return nil, fmt.Errorf("OpenProcessToken: %w", err)
	}
	defer own.Close()
	if err := windows.DuplicateTokenEx(own, windows.TOKEN_ALL_ACCESS, nil, windows.SecurityIdentification, windows.TokenPrimary, &token); err != nil {
		return nil, fmt.Errorf("DuplicateTokenEx: %w", err)
	}
	defer token.Close()
	if err := windows.SetTokenInformation(token, windows.TokenSessionId, (*byte)(unsafe.Pointer(&id)), 4); err != nil {
		return nil, fmt.Errorf("SetTokenInformation: %w", err)
	}
	const disableMaxPrivilege = 1
	if ok, _, err := procCreateRestrictedToken.Call(uintptr(token), disableMaxPrivilege, 0, 0, 0, 0, 0, 0, uintptr(unsafe.Pointer(&limited))); ok == 0 {
		return nil, fmt.Errorf("CreateRestrictedToken: %w", err)
	}
	defer limited.Close()

	var theirs, ours [3]*os.File
	defer func() {
		for _, f := range theirs {
			if f != nil {
				f.Close()
			}
		}
	}()
	for i := range 3 {
		r, w, err := os.Pipe()
		if err != nil {
			return nil, err
		}
		if theirs[i], ours[i] = w, r; i == 0 {
			theirs[i], ours[i] = r, w
		}
		if err := windows.SetHandleInformation(windows.Handle(theirs[i].Fd()), windows.HANDLE_FLAG_INHERIT, windows.HANDLE_FLAG_INHERIT); err != nil {
			return nil, err
		}
	}
	path, err := os.Executable()
	if err != nil {
		return nil, err
	}
	start := windows.StartupInfo{
		Desktop: windows.StringToUTF16Ptr(`winsta0\default`), Flags: windows.STARTF_USESTDHANDLES,
		StdInput: windows.Handle(theirs[0].Fd()), StdOutput: windows.Handle(theirs[1].Fd()), StdErr: windows.Handle(theirs[2].Fd()),
	}
	start.Cb = uint32(unsafe.Sizeof(start))
	var process windows.ProcessInformation
	err = windows.CreateProcessAsUser(limited, windows.StringToUTF16Ptr(path), windows.StringToUTF16Ptr(windows.ComposeCommandLine([]string{path, "agent"})),
		nil, nil, true, windows.CREATE_NO_WINDOW, nil, nil, &start, &process)
	if err != nil {
		for _, f := range ours {
			f.Close()
		}
		return nil, fmt.Errorf("CreateProcessAsUser: %w", err)
	}
	windows.CloseHandle(process.Thread)
	go func() {
		defer ours[2].Close()
		_, _ = io.Copy(log.Writer(), ours[2])
	}()
	return &agentProcess{process: process.Process, in: ours[0], out: ours[1]}, nil
}
