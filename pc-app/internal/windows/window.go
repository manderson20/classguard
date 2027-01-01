//go:build windows

package windows

import (
	"image"
	"log"
	"runtime"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

// window is a plain window that shows a picture.
type window struct {
	handle uintptr
	// Returns whether it dealt with the message, and what to answer.
	on func(message uint32, w, l uintptr) (bool, uintptr)

	mu     sync.Mutex
	pixels []byte // blue, green, red, nothing
	size   image.Point
}

var (
	windowsByHandle sync.Map // uintptr -> *window
	creating        *window
	creatingMu      sync.Mutex

	className   = windows.StringToUTF16Ptr("ClassGuard")
	moduleHand  windows.Handle
	registering = sync.OnceFunc(func() {
		_ = windows.GetModuleHandleEx(0, nil, &moduleHand)
		arrow, _, _ := procLoadCursor.Call(0, 32512)
		class := wndClassEx{WndProc: windows.NewCallback(windowProc), Instance: moduleHand, Cursor: windows.Handle(arrow), ClassName: className}
		class.Size = uint32(unsafe.Sizeof(class))
		if ok, _, err := procRegisterClassEx.Call(uintptr(unsafe.Pointer(&class))); ok == 0 {
			log.Printf("RegisterClassEx: %v", err)
		}
	})
)

func windowProc(handle, message, wParam, lParam uintptr) uintptr {
	w := creating
	if known, ok := windowsByHandle.Load(handle); ok {
		w = known.(*window)
	}
	if w != nil {
		if w.on != nil {
			if done, answer := w.on(uint32(message), wParam, lParam); done {
				return answer
			}
		}
		switch message {
		case wmPaint:
			w.paint(handle)
			return 0
		case wmEraseBkgnd:
			return 1
		}
	}
	answer, _, _ := procDefWindowProc.Call(handle, message, wParam, lParam)
	return answer
}

// newWindow makes a window on the desktop of this thread, which has to run
// messages for it.
func newWindow(title string, exStyle uintptr, at image.Rectangle, on func(uint32, uintptr, uintptr) (bool, uintptr)) *window {
	registering()
	creatingMu.Lock()
	defer creatingMu.Unlock()
	w := &window{on: on}
	creating = w
	handle, _, err := procCreateWindowEx.Call(exStyle, uintptr(unsafe.Pointer(className)), text(title), wsPopup,
		uintptr(at.Min.X), uintptr(at.Min.Y), uintptr(at.Dx()), uintptr(at.Dy()), 0, 0, uintptr(moduleHand), 0)
	creating = nil
	if handle == 0 {
		log.Printf("CreateWindowEx: %v", err)
		return nil
	}
	w.handle = handle
	windowsByHandle.Store(handle, w)
	return w
}

func (w *window) destroy() {
	windowsByHandle.Delete(w.handle)
	procDestroyWindow.Call(w.handle)
}

// show puts a picture in the window. It can be called from any thread.
func (w *window) show(img *image.RGBA) {
	pixels := make([]byte, len(img.Pix))
	for i := 0; i+3 < len(pixels); i += 4 {
		pixels[i], pixels[i+1], pixels[i+2] = img.Pix[i+2], img.Pix[i+1], img.Pix[i]
	}
	w.mu.Lock()
	w.pixels, w.size = pixels, img.Bounds().Size()
	w.mu.Unlock()
	procInvalidateRect.Call(w.handle, 0, 0)
}

func (w *window) paint(handle uintptr) {
	var ps paintStruct
	dc, _, _ := procBeginPaint.Call(handle, uintptr(unsafe.Pointer(&ps)))
	defer procEndPaint.Call(handle, uintptr(unsafe.Pointer(&ps)))
	w.mu.Lock()
	defer w.mu.Unlock()
	if len(w.pixels) == 0 {
		return
	}
	info := newBitmapInfo(w.size.X, w.size.Y)
	procSetDIBitsToDevice.Call(dc, 0, 0, uintptr(w.size.X), uintptr(w.size.Y), 0, 0, 0, uintptr(w.size.Y),
		uintptr(unsafe.Pointer(&w.pixels[0])), uintptr(unsafe.Pointer(info)), 0)
}

// runMessages works until PostQuitMessage.
func runMessages() {
	var m msg
	for {
		more, _, _ := procGetMessage.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(more) <= 0 {
			return
		}
		procTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
		procDispatchMessage.Call(uintptr(unsafe.Pointer(&m)))
	}
}

// display is one monitor, in real pixels.
type display struct {
	box   image.Rectangle
	work  image.Rectangle
	scale float64
	main  bool
}

var (
	displaysMu sync.Mutex
	found      []display
	onMonitor  = windows.NewCallback(func(monitor, _, _, _ uintptr) uintptr {
		info := monitorInfo{}
		info.Size = uint32(unsafe.Sizeof(info))
		procGetMonitorInfo.Call(monitor, uintptr(unsafe.Pointer(&info)))
		x, y := uint32(96), uint32(96)
		if procGetDpiForMonitor.Find() == nil {
			procGetDpiForMonitor.Call(monitor, 0, uintptr(unsafe.Pointer(&x)), uintptr(unsafe.Pointer(&y)))
		}
		area := func(r rect) image.Rectangle {
			return image.Rect(int(r.Left), int(r.Top), int(r.Right), int(r.Bottom))
		}
		found = append(found, display{area(info.Monitor), area(info.Work), float64(x) / 96, info.Flags&1 != 0})
		return 1
	})
)

func displays() []display {
	displaysMu.Lock()
	defer displaysMu.Unlock()
	found = nil
	procEnumDisplayMonitors.Call(0, 0, onMonitor, 0)
	return append([]display{}, found...)
}

func mainDisplay() display {
	all := displays()
	for _, d := range all {
		if d.main {
			return d
		}
	}
	if len(all) > 0 {
		return all[0]
	}
	return display{box: image.Rect(0, 0, 1024, 768), work: image.Rect(0, 0, 1024, 728), scale: 1, main: true}
}

// onOwnThread runs work on a thread that is thrown away afterwards, because
// windows and desktops belong to a thread.
func onOwnThread(work func()) {
	go func() {
		runtime.LockOSThread()
		work()
	}()
}
