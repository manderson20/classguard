//go:build windows

// Package windows is everything that only Windows needs.
package windows

import (
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	user32   = windows.NewLazySystemDLL("user32.dll")
	gdi32    = windows.NewLazySystemDLL("gdi32.dll")
	kernel32 = windows.NewLazySystemDLL("kernel32.dll")
	shell32  = windows.NewLazySystemDLL("shell32.dll")
	wtsapi32 = windows.NewLazySystemDLL("wtsapi32.dll")
	secur32  = windows.NewLazySystemDLL("secur32.dll")
	powrprof = windows.NewLazySystemDLL("powrprof.dll")
	shcore   = windows.NewLazySystemDLL("shcore.dll")
	advapi32 = windows.NewLazySystemDLL("advapi32.dll")

	procRegisterClassEx       = user32.NewProc("RegisterClassExW")
	procCreateWindowEx        = user32.NewProc("CreateWindowExW")
	procDestroyWindow         = user32.NewProc("DestroyWindow")
	procDefWindowProc         = user32.NewProc("DefWindowProcW")
	procShowWindow            = user32.NewProc("ShowWindow")
	procShowWindowAsync       = user32.NewProc("ShowWindowAsync")
	procIsIconic              = user32.NewProc("IsIconic")
	procGetClassName          = user32.NewProc("GetClassNameW")
	procSetWindowPos          = user32.NewProc("SetWindowPos")
	procSetForegroundWindow   = user32.NewProc("SetForegroundWindow")
	procSetFocus              = user32.NewProc("SetFocus")
	procInvalidateRect        = user32.NewProc("InvalidateRect")
	procBeginPaint            = user32.NewProc("BeginPaint")
	procEndPaint              = user32.NewProc("EndPaint")
	procGetMessage            = user32.NewProc("GetMessageW")
	procTranslateMessage      = user32.NewProc("TranslateMessage")
	procDispatchMessage       = user32.NewProc("DispatchMessageW")
	procPostMessage           = user32.NewProc("PostMessageW")
	procPostQuitMessage       = user32.NewProc("PostQuitMessage")
	procSetTimer              = user32.NewProc("SetTimer")
	procKillTimer             = user32.NewProc("KillTimer")
	procLoadCursor            = user32.NewProc("LoadCursorW")
	procSetCursor             = user32.NewProc("SetCursor")
	procGetSystemMetrics      = user32.NewProc("GetSystemMetrics")
	procEnumDisplayMonitors   = user32.NewProc("EnumDisplayMonitors")
	procGetMonitorInfo        = user32.NewProc("GetMonitorInfoW")
	procEnumWindows           = user32.NewProc("EnumWindows")
	procEnumChildWindows      = user32.NewProc("EnumChildWindows")
	procIsWindowVisible       = user32.NewProc("IsWindowVisible")
	procGetWindowTextLength   = user32.NewProc("GetWindowTextLengthW")
	procGetWindowLongPtr      = user32.NewProc("GetWindowLongPtrW")
	procGetWindow             = user32.NewProc("GetWindow")
	procGetForegroundWindow   = user32.NewProc("GetForegroundWindow")
	procGetWindowThreadPID    = user32.NewProc("GetWindowThreadProcessId")
	procGetLastInputInfo      = user32.NewProc("GetLastInputInfo")
	procOpenInputDesktop      = user32.NewProc("OpenInputDesktop")
	procOpenDesktop           = user32.NewProc("OpenDesktopW")
	procCreateDesktop         = user32.NewProc("CreateDesktopW")
	procSwitchDesktop         = user32.NewProc("SwitchDesktop")
	procSetThreadDesktop      = user32.NewProc("SetThreadDesktop")
	procCloseDesktop          = user32.NewProc("CloseDesktop")
	procGetUserObjectInfo     = user32.NewProc("GetUserObjectInformationW")
	procGetDC                 = user32.NewProc("GetDC")
	procReleaseDC             = user32.NewProc("ReleaseDC")
	procSetDPIContext         = user32.NewProc("SetProcessDpiAwarenessContext")
	procRegisterPowerNotice   = user32.NewProc("RegisterPowerSettingNotification")
	procChangeWindowFilter    = user32.NewProc("ChangeWindowMessageFilterEx")
	procRegisterWindowMessage = user32.NewProc("RegisterWindowMessageW")
	procCreateIconIndirect    = user32.NewProc("CreateIconIndirect")
	procDestroyIcon           = user32.NewProc("DestroyIcon")
	procCreateCompatibleDC    = gdi32.NewProc("CreateCompatibleDC")
	procCreateCompatibleBmp   = gdi32.NewProc("CreateCompatibleBitmap")
	procCreateBitmap          = gdi32.NewProc("CreateBitmap")
	procSelectObject          = gdi32.NewProc("SelectObject")
	procDeleteObject          = gdi32.NewProc("DeleteObject")
	procDeleteDC              = gdi32.NewProc("DeleteDC")
	procBitBlt                = gdi32.NewProc("BitBlt")
	procStretchBlt            = gdi32.NewProc("StretchBlt")
	procSetStretchBltMode     = gdi32.NewProc("SetStretchBltMode")
	procGetDIBits             = gdi32.NewProc("GetDIBits")
	procSetDIBitsToDevice     = gdi32.NewProc("SetDIBitsToDevice")
	procShellNotifyIcon       = shell32.NewProc("Shell_NotifyIconW")
	procShellExecute          = shell32.NewProc("ShellExecuteW")
	procGetTickCount          = kernel32.NewProc("GetTickCount")
	procGetTickCount64        = kernel32.NewProc("GetTickCount64")
	procGetFirmwareTable      = kernel32.NewProc("GetSystemFirmwareTable")
	procAttachConsole         = kernel32.NewProc("AttachConsole")
	procGetDpiForMonitor      = shcore.NewProc("GetDpiForMonitor")
	procPowerInformation      = powrprof.NewProc("CallNtPowerInformation")
	procGetUserNameEx         = secur32.NewProc("GetUserNameExW")
	procImpersonate           = advapi32.NewProc("ImpersonateLoggedOnUser")
	procCreateRestrictedToken = advapi32.NewProc("CreateRestrictedToken")
)

type rect struct{ Left, Top, Right, Bottom int32 }
type point struct{ X, Y int32 }

type wndClassEx struct {
	Size, Style                        uint32
	WndProc                            uintptr
	ClsExtra, WndExtra                 int32
	Instance, Icon, Cursor, Background windows.Handle
	MenuName, ClassName                *uint16
	IconSm                             windows.Handle
}

type msg struct {
	Window  windows.HWND
	Message uint32
	WParam  uintptr
	LParam  uintptr
	Time    uint32
	Point   point
	_       uint32
}

type paintStruct struct {
	DC        windows.Handle
	Erase     int32
	Paint     rect
	Restore   int32
	IncUpdate int32
	Reserved  [32]byte
}

type monitorInfo struct {
	Size          uint32
	Monitor, Work rect
	Flags         uint32
}

type bitmapInfo struct {
	Size                   uint32
	Width, Height          int32
	Planes, BitCount       uint16
	Compression, SizeImage uint32
	XPels, YPels           int32
	ClrUsed, ClrImportant  uint32
	Colors                 [4]uint32
}

func newBitmapInfo(w, h int) *bitmapInfo {
	// A negative height: the first row is the top one.
	return &bitmapInfo{Size: 40, Width: int32(w), Height: -int32(h), Planes: 1, BitCount: 32}
}

const (
	wmDestroy      = 0x0002
	wmPaint        = 0x000F
	wmClose        = 0x0010
	wmQueryEnd     = 0x0011
	wmEraseBkgnd   = 0x0014
	wmSetCursor    = 0x0020
	wmMouseActive  = 0x0021
	wmKeyDown      = 0x0100
	wmChar         = 0x0102
	wmSysKeyDown   = 0x0104
	wmSysCommand   = 0x0112
	wmTimer        = 0x0113
	wmLButtonDown  = 0x0201
	wmLButtonUp    = 0x0202
	wmPowerNotice  = 0x0218
	wmDisplayShift = 0x007E
	wmUser         = 0x0400

	wsPopup        = 0x80000000
	wsExTopmost    = 0x00000008
	wsExToolWindow = 0x00000080
	wsExNoActivate = 0x08000000
	wsExAppWindow  = 0x00040000

	swHide            = 0
	swShow            = 5
	swShowNoActivate  = 4
	hwndTopmost       = ^uintptr(0) // -1
	swpNoActivate     = 0x0010
	swpNoMove         = 0x0002
	swpNoSize         = 0x0001
	srcCopy           = 0x00CC0020
	captureBlt        = 0x40000000
	genericAll        = 0x10000000
	desktopReadSwitch = 0x0101 // read objects and switch to it
)

var texts sync.Map

// text is for the few fixed texts that ClassGuard gives to Windows. They are
// kept, so that the address stays good.
func text(s string) uintptr {
	p, _ := texts.LoadOrStore(s, windows.StringToUTF16Ptr(s))
	return uintptr(unsafe.Pointer(p.(*uint16)))
}

// desktopName says which desktop a handle is, such as "Default" or "Winlogon".
func desktopName(desktop uintptr) string {
	var name [128]uint16
	var n uint32
	procGetUserObjectInfo.Call(desktop, 2, uintptr(unsafe.Pointer(&name)), unsafe.Sizeof(name), uintptr(unsafe.Pointer(&n)))
	return windows.UTF16ToString(name[:])
}

// inputDesktop is the name of the desktop that is on the screen. It is empty for
// a program that may not know, which means that Windows itself has the screen.
func inputDesktop() string {
	d, _, _ := procOpenInputDesktop.Call(0, 0, 1)
	if d == 0 {
		return ""
	}
	defer procCloseDesktop.Call(d)
	return desktopName(d)
}
