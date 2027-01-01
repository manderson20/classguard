//go:build windows

package windows

import (
	"image"
	"log"
	"sync"
	"sync/atomic"
	"unsafe"

	"golang.org/x/sys/windows"

	"github.com/manderson20/classguard/pc-app/internal/screen"
)

const (
	msgWork = wmUser + 10 // something is in the queue
	msgTray = wmUser + 11 // from the icon
	trayID  = 1
)

// tray has the icon beside the clock and the short messages, on the student's
// own desktop.
type tray struct {
	window  *window
	ready   chan struct{}
	mu      sync.Mutex
	queue   []func()
	notice  *window
	icon    uintptr
	added   bool
	watched bool
	about   string
}

type notifyIconData struct {
	Size            uint32
	Window          uintptr
	ID, Flags       uint32
	CallbackMessage uint32
	Icon            uintptr
	Tip             [128]uint16
	State, Mask     uint32
	Info            [256]uint16
	Version         uint32
	InfoTitle       [64]uint16
	InfoFlags       uint32
	GUID            windows.GUID
	BalloonIcon     uintptr
}

func newTray(displayOff *atomic.Bool) *tray {
	t := &tray{ready: make(chan struct{})}
	onOwnThread(func() {
		created, _, _ := procRegisterWindowMessage.Call(text("TaskbarCreated"))
		t.window = newWindow("ClassGuard", wsExToolWindow, image.Rect(0, 0, 1, 1), func(message uint32, w, l uintptr) (bool, uintptr) {
			switch {
			case message == msgWork:
				t.mu.Lock()
				work := t.queue
				t.queue = nil
				t.mu.Unlock()
				for _, do := range work {
					do()
				}
				return true, 0
			case message == msgTray:
				if l&0xFFFF == wmLButtonUp && t.about != "" {
					t.showNotice(t.about)
				}
				return true, 0
			case message == uint32(created):
				// Explorer started again.
				t.added = false
				t.setIcon()
				return true, 0
			case message == wmPowerNotice && w == 0x8013 && l != 0:
				// The display is off (0), on (1) or dimmed (2).
				setting := (*struct {
					GUID windows.GUID
					Size uint32
					Data byte
				})(*(*unsafe.Pointer)(unsafe.Pointer(&l)))
				displayOff.Store(setting.Data == 0)
				return true, 1
			case message == wmTimer:
				t.hideNotice()
				return true, 0
			case message == wmClose:
				return true, 0
			}
			return false, 0
		})
		close(t.ready)
		if t.window == nil {
			return
		}
		// The icon's messages come from Explorer, which has fewer rights.
		for _, message := range []uintptr{msgTray, created} {
			procChangeWindowFilter.Call(t.window.handle, message, 1, 0)
		}
		display := windows.GUID{Data1: 0x2B84C20E, Data2: 0xAD23, Data3: 0x4DDF, Data4: [8]byte{0x93, 0xDB, 0x05, 0xFF, 0xBD, 0x7E, 0xFC, 0xA5}}
		procRegisterPowerNotice.Call(t.window.handle, uintptr(unsafe.Pointer(&display)), 0)
		runMessages()
	})
	<-t.ready
	return t
}

// do runs something on the thread of the windows.
func (t *tray) do(work func()) {
	if t.window == nil {
		return
	}
	t.mu.Lock()
	t.queue = append(t.queue, work)
	t.mu.Unlock()
	procPostMessage.Call(t.window.handle, msgWork, 0, 0)
}

func (d *Desk) ShowNotice(text string) { d.tray.do(func() { d.tray.showNotice(text) }) }

func (d *Desk) SetIcon(watched bool, about string) {
	d.tray.do(func() {
		d.tray.watched, d.tray.about = watched, about
		d.tray.setIcon()
	})
}

func (t *tray) showNotice(text string) {
	t.hideNotice()
	d := mainDisplay()
	img := screen.Notice(text, d.scale)
	size := img.Bounds().Size()
	at := image.Pt(d.work.Min.X+(d.work.Dx()-size.X)/2, d.work.Min.Y+int(16*d.scale))
	t.notice = newWindow(text, wsExTopmost|wsExToolWindow|wsExNoActivate, image.Rectangle{Min: at, Max: at.Add(size)}, func(message uint32, _, _ uintptr) (bool, uintptr) {
		switch message {
		case wmMouseActive:
			return true, 3 // don't take the keyboard away from the app in front
		case wmLButtonUp, wmClose:
			t.do(t.hideNotice)
			return true, 0
		}
		return false, 0
	})
	if t.notice == nil {
		return
	}
	t.notice.show(img)
	procShowWindow.Call(t.notice.handle, swShowNoActivate)
	procSetTimer.Call(t.window.handle, 1, 8000, 0)
}

func (t *tray) hideNotice() {
	procKillTimer.Call(t.window.handle, 1)
	if t.notice != nil {
		t.notice.destroy()
		t.notice = nil
	}
}

func (t *tray) setIcon() {
	old := t.icon
	size, _, _ := procGetSystemMetrics.Call(49)
	t.icon = makeIcon(screen.Icon(max(16, int(size)), t.watched))
	data := notifyIconData{Window: t.window.handle, ID: trayID, Flags: 1 | 2 | 4, CallbackMessage: msgTray, Icon: t.icon}
	data.Size = uint32(unsafe.Sizeof(data))
	tip := "ClassGuard is on. Click to see what your school can see."
	if t.watched {
		tip = "ClassGuard: your teacher can see this screen right now."
	}
	copy(data.Tip[:127], windows.StringToUTF16(tip))
	const add, change = 0, 1
	if t.added {
		if ok, _, _ := procShellNotifyIcon.Call(change, uintptr(unsafe.Pointer(&data))); ok == 0 {
			t.added = false
		}
	}
	if !t.added {
		ok, _, err := procShellNotifyIcon.Call(add, uintptr(unsafe.Pointer(&data)))
		// Before Explorer has started, it says so itself later.
		if t.added = ok != 0; !t.added {
			log.Printf("icon: %v", err)
		}
	}
	if old != 0 {
		procDestroyIcon.Call(old)
	}
}

func makeIcon(img *image.RGBA) uintptr {
	size := img.Bounds().Size()
	pixels := make([]byte, len(img.Pix))
	for i := 0; i < len(pixels); i += 4 {
		pixels[i], pixels[i+1], pixels[i+2], pixels[i+3] = img.Pix[i+2], img.Pix[i+1], img.Pix[i], img.Pix[i+3]
	}
	mask := make([]byte, (size.X+15)/16*2*size.Y)
	color, _, _ := procCreateBitmap.Call(uintptr(size.X), uintptr(size.Y), 1, 32, uintptr(unsafe.Pointer(&pixels[0])))
	mono, _, _ := procCreateBitmap.Call(uintptr(size.X), uintptr(size.Y), 1, 1, uintptr(unsafe.Pointer(&mask[0])))
	defer procDeleteObject.Call(color)
	defer procDeleteObject.Call(mono)
	info := struct {
		Icon        int32
		X, Y        uint32
		Mask, Color uintptr
	}{1, 0, 0, mono, color}
	icon, _, _ := procCreateIconIndirect.Call(uintptr(unsafe.Pointer(&info)))
	return icon
}
