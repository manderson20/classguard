//go:build windows

package windows

import (
	"errors"
	"image"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"github.com/manderson20/classguard/pc-app/internal/agent"
	"github.com/manderson20/classguard/pc-app/internal/core"
	"github.com/manderson20/classguard/pc-app/internal/link"
)

// Desk is the screen of one person who is signed in to Windows.
type Desk struct {
	session uint32

	mu      sync.Mutex
	lock    *lockDesktop
	windows map[int][]uintptr // the ones that can be seen, by program

	files      map[string]fileNames
	displayOff atomic.Bool
	tray       *tray
}

func NewDesk() *Desk {
	// Real pixels on every display, whatever its scale.
	if procSetDPIContext.Find() == nil {
		procSetDPIContext.Call(^uintptr(3)) // per monitor, version 2
	}
	d := &Desk{files: map[string]fileNames{}}
	_ = windows.ProcessIdToSessionId(uint32(os.Getpid()), &d.session)
	d.tray = newTray(&d.displayOff)
	return d
}

func (d *Desk) Problem() string { return "" }

// ---- Programs ----

type fileNames struct{ id, name, original string }

// Folders that a student can't write to.
var protected = sync.OnceValue(func() (folders []string) {
	for _, id := range []*windows.KNOWNFOLDERID{windows.FOLDERID_Windows, windows.FOLDERID_ProgramFilesX64, windows.FOLDERID_ProgramFilesX86} {
		if path, err := windows.KnownFolderPath(id, 0); err == nil {
			folders = append(folders, strings.ToLower(path)+`\`)
		}
	}
	return
})

func isProtected(path string) bool {
	path = strings.ToLower(path)
	// Windows itself has folders that everyone can write to.
	for _, open := range []string{`\windows\temp\`, `\windows\tasks\`, `\windows\tracing\`, `\system32\spool\drivers\color\`} {
		if strings.Contains(path, open) {
			return false
		}
	}
	for _, folder := range protected() {
		if strings.HasPrefix(path, folder) {
			return true
		}
	}
	return false
}

func (d *Desk) namesOf(pid uint32) (string, fileNames) {
	process, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return "", fileNames{}
	}
	defer windows.CloseHandle(process)
	var buffer [1024]uint16
	n := uint32(len(buffer))
	if windows.QueryFullProcessImageName(process, 0, &buffer[0], &n) != nil {
		return "", fileNames{}
	}
	path := windows.UTF16ToString(buffer[:n])
	d.mu.Lock()
	defer d.mu.Unlock()
	names, ok := d.files[path]
	if !ok {
		names = readNames(path)
		if len(d.files) > 2000 {
			clear(d.files)
		}
		d.files[path] = names
	}
	return path, names
}

func readNames(path string) fileNames {
	id := strings.ToLower(filepath.Base(path))
	names := fileNames{id: id, name: strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))}
	// A student's own "explorer.exe" isn't the one that Windows needs.
	if !core.CanBlock(id) && !isProtected(path) {
		names.id = strings.ToLower(filepath.Base(filepath.Dir(path))) + `\` + id
	}
	size, err := windows.GetFileVersionInfoSize(path, nil)
	if err != nil || size == 0 {
		return names
	}
	info := make([]byte, size)
	if windows.GetFileVersionInfo(path, 0, size, unsafe.Pointer(&info[0])) != nil {
		return names
	}
	var language *[2]uint16
	var n uint32
	if windows.VerQueryValue(unsafe.Pointer(&info[0]), `\VarFileInfo\Translation`, unsafe.Pointer(&language), &n) != nil || n < 4 {
		return names
	}
	const digits = "0123456789abcdef"
	hex := ""
	for _, v := range language {
		for shift := 12; shift >= 0; shift -= 4 {
			hex += string(digits[v>>shift&15])
		}
	}
	read := func(name string) string {
		var value *uint16
		if windows.VerQueryValue(unsafe.Pointer(&info[0]), `\StringFileInfo\`+hex+`\`+name, unsafe.Pointer(&value), &n) != nil || n == 0 {
			return ""
		}
		return strings.TrimSpace(windows.UTF16ToString(unsafe.Slice(value, n)))
	}
	if description := read("FileDescription"); description != "" {
		names.name = description
	}
	names.original = strings.TrimSuffix(strings.ToLower(read("OriginalFilename")), ".mui")
	if !core.CanBlock(names.original) && !isProtected(path) {
		names.original = ""
	}
	return names
}

var (
	enumMu   sync.Mutex
	enumSeen func(window uintptr)
	onWindow = windows.NewCallback(func(window, _ uintptr) uintptr { enumSeen(window); return 1 })
)

func eachWindow(parent uintptr, do func(window uintptr)) {
	enumMu.Lock()
	defer enumMu.Unlock()
	enumSeen = do
	if parent == 0 {
		procEnumWindows.Call(onWindow, 0)
	} else {
		procEnumChildWindows.Call(parent, onWindow, 0)
	}
}

func pidOf(window uintptr) uint32 {
	var pid uint32
	procGetWindowThreadPID.Call(window, uintptr(unsafe.Pointer(&pid)))
	return pid
}

// realPID sees through the frame that Windows puts around apps from its store.
func (d *Desk) realPID(window uintptr) uint32 {
	pid := pidOf(window)
	if _, names := d.namesOf(pid); names.id != "applicationframehost.exe" {
		return pid
	}
	inside := pid
	eachWindow(window, func(child uintptr) {
		if p := pidOf(child); p != pid {
			inside = p
		}
	})
	return inside
}

// An app's window: it can be seen, has a name and would be in the taskbar.
func isAppWindow(window uintptr) bool {
	if on, _, _ := procIsWindowVisible.Call(window); on == 0 {
		return false
	}
	if n, _, _ := procGetWindowTextLength.Call(window); n == 0 {
		return false
	}
	if owner, _, _ := procGetWindow.Call(window, 4); owner != 0 {
		return false
	}
	if style, _, _ := procGetWindowLongPtr.Call(window, ^uintptr(19)); style&wsExToolWindow != 0 {
		return false
	}
	var cloaked uint32
	_ = windows.DwmGetWindowAttribute(windows.HWND(window), windows.DWMWA_CLOAKED, unsafe.Pointer(&cloaked), 4)
	return cloaked == 0
}

func (d *Desk) Programs() []agent.Program {
	var all []uintptr
	eachWindow(0, func(window uintptr) { all = append(all, window) })
	visible := map[int][]uintptr{}
	for _, window := range all {
		if isAppWindow(window) {
			pid := int(d.realPID(window))
			visible[pid] = append(visible[pid], window)
		}
	}
	d.mu.Lock()
	d.windows = visible
	d.mu.Unlock()

	snapshot, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil
	}
	defer windows.CloseHandle(snapshot)
	var programs []agent.Program
	entry := windows.ProcessEntry32{}
	entry.Size = uint32(unsafe.Sizeof(entry))
	for err = windows.Process32First(snapshot, &entry); err == nil; err = windows.Process32Next(snapshot, &entry) {
		pid, session := entry.ProcessID, uint32(0)
		if pid == uint32(os.Getpid()) || windows.ProcessIdToSessionId(pid, &session) != nil || session != d.session {
			continue
		}
		if _, names := d.namesOf(pid); names.id != "" {
			programs = append(programs, agent.Program{
				PID: int(pid), App: core.App{ID: names.id, Name: names.name}, Original: names.original, Visible: len(visible[int(pid)]) > 0,
			})
		}
	}
	return programs
}

func (d *Desk) AskToClose(pid int) {
	d.mu.Lock()
	defer d.mu.Unlock()
	for _, window := range d.windows[pid] {
		procPostMessage.Call(window, wmClose, 0, 0)
	}
}

func (d *Desk) Minimize(pid int) {
	d.mu.Lock()
	defer d.mu.Unlock()
	for _, window := range d.windows[pid] {
		if small, _, _ := procIsIconic.Call(window); small == 0 {
			procShowWindowAsync.Call(window, 7) // without giving it the keyboard
		}
	}
}

// Explorer's folders. Explorer itself is also the desktop and the taskbar.
func (d *Desk) CloseFolders() {
	var folders []uintptr
	eachWindow(0, func(window uintptr) {
		var name [32]uint16
		n, _, _ := procGetClassName.Call(window, uintptr(unsafe.Pointer(&name[0])), uintptr(len(name)))
		if n > 0 && windows.UTF16ToString(name[:n]) == "CabinetWClass" {
			folders = append(folders, window)
		}
	})
	for _, window := range folders {
		procPostMessage.Call(window, wmClose, 0, 0)
	}
}

func (d *Desk) Kill(pid int) {
	process, err := windows.OpenProcess(windows.PROCESS_TERMINATE, false, uint32(pid))
	if err == nil {
		err = windows.TerminateProcess(process, 1)
		windows.CloseHandle(process)
	}
	if err != nil && !errors.Is(err, windows.ERROR_INVALID_PARAMETER) {
		log.Printf("closing %d: %v", pid, err)
	}
}

func (d *Desk) HasChrome() bool {
	key, err := registry.OpenKey(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe`, registry.QUERY_VALUE)
	if err != nil {
		return false
	}
	defer key.Close()
	path, _, err := key.GetStringValue("")
	if err != nil {
		return false
	}
	_, err = os.Stat(strings.Trim(path, `"`))
	return err == nil
}

func (d *Desk) InExam() bool {
	for _, p := range d.Programs() {
		// One in a folder that a student can write to has another ID.
		if p.ID == "safeexambrowser.exe" || p.ID == "safeexambrowser.client.exe" {
			return true
		}
	}
	return false
}

// ---- What is on the screen ----

func (d *Desk) Look() link.Look {
	var look link.Look
	input := struct{ size, tick uint32 }{size: 8}
	if ok, _, _ := procGetLastInputInfo.Call(uintptr(unsafe.Pointer(&input))); ok != 0 {
		now, _, _ := procGetTickCount.Call()
		look.Idle = float64(uint32(now)-input.tick) / 1000
	}
	var state uint32
	if status, _, _ := procPowerInformation.Call(16, 0, 0, uintptr(unsafe.Pointer(&state)), 4); status == 0 {
		look.KeptOn = state&2 != 0
	}
	// Locked, signing in, or asking for an administrator.
	look.Away = d.displayOff.Load() || inputDesktop() != "Default"
	if window, _, _ := procGetForegroundWindow.Call(); window != 0 {
		_, names := d.namesOf(d.realPID(window))
		look.Front = core.App{ID: names.id, Name: names.name}
		look.Away = look.Away || names.id == "lockapp.exe"
	}
	for _, p := range d.Programs() {
		// Explorer is always open, so that says nothing.
		if p.Visible && p.ID != "explorer.exe" {
			look.Others = append(look.Others, p.App)
		}
	}
	return look
}

func (d *Desk) Pictures(mainOnly bool) ([]image.Image, error) {
	d.mu.Lock()
	lock := d.lock
	d.mu.Unlock()
	if lock != nil {
		// The apps behind it can't be seen now, also not by a teacher.
		size := mainDisplay().box.Size()
		return []image.Image{lock.current().Draw(size, mainDisplay().scale, false)}, nil
	}
	if name := inputDesktop(); name != "Default" {
		return nil, errors.New("Windows is showing its own screen")
	}
	dc, _, err := procGetDC.Call(0)
	if dc == 0 {
		return nil, err
	}
	defer procReleaseDC.Call(0, dc)
	var pictures []image.Image
	for _, display := range displays() {
		if mainOnly && !display.main {
			continue
		}
		picture, err := capture(dc, display.box)
		if err != nil {
			return nil, err
		}
		pictures = append(pictures, picture)
	}
	return pictures, nil
}

func capture(dc uintptr, from image.Rectangle) (image.Image, error) {
	// Windows makes it smaller faster than Go does.
	w, h := from.Dx(), from.Dy()
	if w > 1600 {
		w, h = 1600, h*1600/w
	}
	memory, _, _ := procCreateCompatibleDC.Call(dc)
	defer procDeleteDC.Call(memory)
	bitmap, _, _ := procCreateCompatibleBmp.Call(dc, uintptr(w), uintptr(h))
	defer procDeleteObject.Call(bitmap)
	old, _, _ := procSelectObject.Call(memory, bitmap)
	procSetStretchBltMode.Call(memory, 4)
	ok, _, err := procStretchBlt.Call(memory, 0, 0, uintptr(w), uintptr(h), dc,
		uintptr(from.Min.X), uintptr(from.Min.Y), uintptr(from.Dx()), uintptr(from.Dy()), srcCopy|captureBlt)
	procSelectObject.Call(memory, old)
	if ok == 0 {
		return nil, err
	}
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	info := newBitmapInfo(w, h)
	if rows, _, err := procGetDIBits.Call(memory, bitmap, 0, uintptr(h), uintptr(unsafe.Pointer(&img.Pix[0])), uintptr(unsafe.Pointer(info)), 0); rows == 0 {
		return nil, err
	}
	for i := 0; i < len(img.Pix); i += 4 {
		img.Pix[i], img.Pix[i+2], img.Pix[i+3] = img.Pix[i+2], img.Pix[i], 255
	}
	return img, nil
}

// ---- The lock screen ----

const (
	lockDesktopName = "ClassGuardLock"
	msgHide         = wmUser + 1
	msgRedraw       = wmUser + 2
)

// lockDesktop shows the lock screen on a desktop of its own, as Windows does for
// its sign-in screen. Nothing of the student's is there: no taskbar, no
// Alt+Tab, no Start, no other app's window and no trackpad gestures to get away.
type lockDesktop struct {
	mu      sync.Mutex
	screen  *agent.LockScreen
	first   uintptr // the window that gets messages
	windows []*window
	shown   []display
	done    chan struct{}
	hide    bool
}

func (l *lockDesktop) current() *agent.LockScreen {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.screen
}

func (l *lockDesktop) post(message uintptr) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.first != 0 {
		procPostMessage.Call(l.first, message, 0, 0)
	}
}

func (d *Desk) ShowLock(screen *agent.LockScreen) {
	d.mu.Lock()
	defer d.mu.Unlock()
	l := d.lock
	if l == nil {
		l = &lockDesktop{done: make(chan struct{})}
	}
	// A tablet without its keyboard.
	slate, _, _ := procGetSystemMetrics.Call(0x2003)
	touch, _, _ := procGetSystemMetrics.Call(94)
	screen.UseKeys(slate == 0 && touch&0x80 != 0)
	l.mu.Lock()
	l.screen = screen
	l.mu.Unlock()
	screen.OnChange(func() { l.post(msgRedraw) })
	if d.lock == nil {
		d.lock = l
		onOwnThread(l.run)
	}
	l.post(msgRedraw)
}

func (d *Desk) HideLock() {
	d.mu.Lock()
	l := d.lock
	d.lock = nil
	d.mu.Unlock()
	if l != nil {
		l.mu.Lock()
		l.hide = true
		l.mu.Unlock()
		l.post(msgHide)
		<-l.done
	}
	// Also what an agent left behind that was ended.
	go backToDefault()
}

// backToDefault shows the student's own desktop again. While Windows shows its
// own screen, such as after Ctrl+Alt+Del, it has to wait.
func backToDefault() {
	for range 600 {
		switch inputDesktop() {
		case "Default":
			return
		case lockDesktopName:
			desktop, _, err := procOpenDesktop.Call(text("Default"), 0, 0, desktopReadSwitch)
			if desktop == 0 {
				log.Printf("OpenDesktop: %v", err)
				break
			}
			procSwitchDesktop.Call(desktop)
			procCloseDesktop.Call(desktop)
		}
		time.Sleep(200 * time.Millisecond)
	}
}

func (l *lockDesktop) run() {
	defer close(l.done)
	desktop, _, err := procCreateDesktop.Call(text(lockDesktopName), 0, 0, 0, genericAll, 0)
	if desktop != 0 {
		if ok, _, err := procSetThreadDesktop.Call(desktop); ok == 0 {
			log.Printf("SetThreadDesktop: %v", err)
			procCloseDesktop.Call(desktop)
			desktop = 0
		}
	} else {
		log.Printf("CreateDesktop: %v", err)
	}
	// Without it, the windows are on the student's desktop, above all others.
	l.cover()
	if desktop != 0 {
		procSwitchDesktop.Call(desktop)
	}
	l.toFront()
	procSetTimer.Call(l.first, 1, 200, 0)
	l.mu.Lock()
	over := l.hide
	l.mu.Unlock()
	if !over {
		l.messages(desktop)
	}
	for _, w := range l.windows {
		w.destroy()
	}
	if desktop == 0 {
		return
	}
	backToDefaultOnce()
	if own, _, _ := procOpenDesktop.Call(text("Default"), 0, 0, genericAll); own != 0 {
		procSetThreadDesktop.Call(own)
	}
	procCloseDesktop.Call(desktop)
}

func backToDefaultOnce() {
	if desktop, _, _ := procOpenDesktop.Call(text("Default"), 0, 0, desktopReadSwitch); desktop != 0 {
		procSwitchDesktop.Call(desktop)
		procCloseDesktop.Call(desktop)
	}
}

func (l *lockDesktop) messages(desktop uintptr) {
	var m msg
	for {
		more, _, _ := procGetMessage.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(more) <= 0 {
			return
		}
		switch {
		case m.Message == msgHide:
			return
		case m.Message == msgRedraw:
			l.draw()
			continue
		case m.Message == wmTimer:
			l.mu.Lock()
			over := l.hide
			l.mu.Unlock()
			if over {
				return
			}
			l.stay(desktop)
			continue
		}
		procTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
		procDispatchMessage.Call(uintptr(unsafe.Pointer(&m)))
	}
}

// stay keeps the lock screen on every display, five times a second.
func (l *lockDesktop) stay(desktop uintptr) {
	if now := displays(); !equalDisplays(now, l.shown) && len(now) > 0 {
		old := l.windows
		l.cover()
		for _, w := range old {
			w.destroy()
		}
		procSetTimer.Call(l.first, 1, 200, 0)
		l.toFront()
	}
	if desktop == 0 {
		l.toFront()
		return
	}
	// Back from Ctrl+Alt+Del or a locked PC, Windows may show the other one.
	if inputDesktop() == "Default" {
		procSwitchDesktop.Call(desktop)
		l.toFront()
	}
}

func equalDisplays(a, b []display) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func (l *lockDesktop) cover() {
	l.shown = displays()
	if len(l.shown) == 0 {
		l.shown = []display{mainDisplay()}
	}
	var all []*window
	var first uintptr
	for _, d := range l.shown {
		w := newWindow("ClassGuard", wsExTopmost|wsExToolWindow, d.box, l.on(d.main))
		if w == nil {
			continue
		}
		all = append(all, w)
		if d.main || first == 0 {
			first = w.handle
		}
	}
	l.windows = all
	l.mu.Lock()
	l.first = first
	l.mu.Unlock()
	l.draw()
	for _, w := range all {
		procShowWindow.Call(w.handle, swShow)
	}
}

func (l *lockDesktop) toFront() {
	for _, w := range l.windows {
		procSetWindowPos.Call(w.handle, hwndTopmost, 0, 0, 0, 0, swpNoMove|swpNoSize|swpNoActivate)
	}
	procSetForegroundWindow.Call(l.first)
	procSetFocus.Call(l.first)
}

func (l *lockDesktop) draw() {
	screen := l.current()
	i := 0
	for _, d := range l.shown {
		if i < len(l.windows) {
			l.windows[i].show(screen.Draw(d.box.Size(), d.scale, d.main))
			i++
		}
	}
}

func (l *lockDesktop) on(main bool) func(uint32, uintptr, uintptr) (bool, uintptr) {
	return func(message uint32, wParam, lParam uintptr) (bool, uintptr) {
		switch message {
		case wmClose, wmSysCommand, wmSysKeyDown:
			return true, 0
		case wmChar:
			if r := rune(wParam); r < 0xD800 || r > 0xDFFF {
				l.current().Key(r)
			}
			return true, 0
		case wmLButtonDown:
			if main {
				l.current().Click(image.Pt(int(int16(lParam)), int(int16(lParam>>16))))
			}
			procSetFocus.Call(l.first)
			return true, 0
		}
		return false, 0
	}
}
