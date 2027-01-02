//go:build linux

package linux

import (
	"errors"
	"fmt"
	"image"
	"log"
	"os/user"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/dpms"
	"github.com/jezek/xgb/randr"
	"github.com/jezek/xgb/res"
	"github.com/jezek/xgb/screensaver"
	"github.com/jezek/xgb/xproto"

	"github.com/manderson20/classguard/pc-app/internal/agent"
	"github.com/manderson20/classguard/pc-app/internal/core"
	"github.com/manderson20/classguard/pc-app/internal/link"
)

// Desk is the screen of one person who is signed in to an X11 desktop.
type Desk struct {
	session string
	uid     uint32
	names   desktopNames
	x       *display11

	mu      sync.Mutex
	windows map[int][]xproto.Window
	lock    *lockCover
	notice  *noticeWindow
	tray    *tray
}

// display11 is one connection to the X server.
type display11 struct {
	*xgb.Conn
	root    xproto.Window
	info    *xproto.ScreenInfo
	atomsMu sync.Mutex
	atoms   map[string]xproto.Atom
}

func connect() (*display11, error) {
	conn, err := xgb.NewConn()
	if err != nil {
		return nil, err
	}
	info := xproto.Setup(conn).DefaultScreen(conn)
	if info.RootDepth != 24 && info.RootDepth != 32 {
		conn.Close()
		return nil, fmt.Errorf("a screen with %d bits of color", info.RootDepth)
	}
	for _, init := range []func(*xgb.Conn) error{randr.Init, screensaver.Init, dpms.Init, res.Init} {
		_ = init(conn) // has() says later whether it's there
	}
	return &display11{Conn: conn, root: info.Root, info: info, atoms: map[string]xproto.Atom{}}, nil
}

func (x *display11) has(extension string) bool {
	x.ExtLock.RLock()
	defer x.ExtLock.RUnlock()
	_, ok := x.Extensions[extension]
	return ok
}

func (x *display11) atom(name string) xproto.Atom {
	x.atomsMu.Lock()
	defer x.atomsMu.Unlock()
	if a, ok := x.atoms[name]; ok {
		return a
	}
	reply, err := xproto.InternAtom(x.Conn, false, uint16(len(name)), name).Reply()
	if err != nil {
		return 0
	}
	x.atoms[name] = reply.Atom
	return reply.Atom
}

func (x *display11) property(w xproto.Window, name string) []byte {
	reply, err := xproto.GetProperty(x.Conn, false, w, x.atom(name), xproto.GetPropertyTypeAny, 0, 1<<16).Reply()
	if err != nil || reply == nil {
		return nil
	}
	return reply.Value
}

func (x *display11) numbers(w xproto.Window, name string) (list []uint32) {
	value := x.property(w, name)
	for i := 0; i+4 <= len(value); i += 4 {
		list = append(list, xgb.Get32(value[i:]))
	}
	return
}

// NewDesk connects to the screen in DISPLAY.
func NewDesk(session, name string) (*Desk, error) {
	u, err := user.Lookup(name)
	if err != nil {
		return nil, err
	}
	uid, err := strconv.ParseUint(u.Uid, 10, 32)
	if err != nil {
		return nil, err
	}
	x, err := connect()
	if err != nil {
		return nil, err
	}
	d := &Desk{session: session, uid: uint32(uid), names: readDesktopNames(), x: x}
	go func() {
		// The connection ends with the desktop, and so does the agent.
		for {
			if event, err := x.WaitForEvent(); event == nil && err == nil {
				log.Fatal("the desktop is gone")
			}
		}
	}()
	d.tray = newTray(d)
	return d, nil
}

func (d *Desk) Problem() string { return "" }

// ---- Programs ----

func (d *Desk) class(w xproto.Window) string {
	parts := strings.Split(string(d.x.property(w, "WM_CLASS")), "\x00")
	if len(parts) >= 2 {
		return parts[1]
	}
	return ""
}

// pid asks the X server whose window it is. Windows say so themselves too, but
// not those of every app.
func (d *Desk) pid(w xproto.Window) int {
	if d.x.has("X-Resource") {
		ask := []res.ClientIdSpec{{Client: uint32(w), Mask: res.ClientIdMaskLocalClientPID}}
		if reply, err := res.QueryClientIds(d.x.Conn, 1, ask).Reply(); err == nil {
			for _, id := range reply.Ids {
				if len(id.Value) > 0 && id.Value[0] != 0 {
					return int(id.Value[0])
				}
			}
		}
	}
	if n := d.x.numbers(w, "_NET_WM_PID"); len(n) > 0 {
		return int(n[0])
	}
	return 0
}

// app names a window's program.
func (d *Desk) app(id, class string) core.App {
	if id == "" || isRunner(id) && class != "" {
		id = strings.ToLower(class)
	}
	return core.App{ID: id, Name: d.names.of(id, class)}
}

func (d *Desk) Programs() []agent.Program {
	windows, classes := map[int][]xproto.Window{}, map[int]string{}
	for _, w := range d.x.numbers(d.x.root, "_NET_CLIENT_LIST") {
		if pid := d.pid(xproto.Window(w)); pid != 0 {
			windows[pid] = append(windows[pid], xproto.Window(w))
			classes[pid] = d.class(xproto.Window(w))
		}
	}
	d.mu.Lock()
	d.windows = windows
	d.mu.Unlock()
	var programs []agent.Program
	for _, p := range processes(d.uid) {
		programs = append(programs, agent.Program{PID: p.pid, App: d.app(p.id, classes[p.pid]), Visible: len(windows[p.pid]) > 0})
	}
	return programs
}

func (d *Desk) AskToClose(pid int) {
	d.mu.Lock()
	windows := d.windows[pid]
	d.mu.Unlock()
	for _, w := range windows {
		d.x.tellManager(w, "_NET_CLOSE_WINDOW", 0, 2)
	}
}

func (d *Desk) Minimize(pid int) {
	d.mu.Lock()
	windows := d.windows[pid]
	d.mu.Unlock()
	hidden := uint32(d.x.atom("_NET_WM_STATE_HIDDEN"))
	for _, w := range windows {
		if !slices.Contains(d.x.numbers(w, "_NET_WM_STATE"), hidden) {
			d.x.tellManager(w, "WM_CHANGE_STATE", 3)
		}
	}
}

// Linux file managers that are also the desktop stay open.
func (d *Desk) CloseFolders() {}

func (x *display11) tellManager(w xproto.Window, name string, data ...uint32) {
	event := xproto.ClientMessageEvent{Format: 32, Window: w, Type: x.atom(name), Data: xproto.ClientMessageDataUnionData32New(append(data, make([]uint32, 5-len(data))...))}
	xproto.SendEvent(x.Conn, false, x.root, xproto.EventMaskSubstructureNotify|xproto.EventMaskSubstructureRedirect, string(event.Bytes()))
}

func (d *Desk) Kill(pid int) {
	if err := syscall.Kill(pid, syscall.SIGKILL); err != nil && !errors.Is(err, syscall.ESRCH) {
		log.Printf("closing %d: %v", pid, err)
	}
}

func (d *Desk) HasChrome() bool { return isProtected("/opt/google/chrome/chrome") }

// Safe Exam Browser doesn't exist for Linux.
func (d *Desk) InExam() bool { return false }

// ---- What is on the screen ----

func (d *Desk) Look() link.Look {
	look := link.Look{KeptOn: soundIsPlaying()}
	look.Away = show("show-session", d.session, "LockedHint")["LockedHint"] == "yes"
	if d.x.has("MIT-SCREEN-SAVER") {
		if info, err := screensaver.QueryInfo(d.x.Conn, xproto.Drawable(d.x.root)).Reply(); err == nil {
			look.Idle = float64(info.MsSinceUserInput) / 1000
			look.Away = look.Away || info.State == screensaver.StateOn
		}
	}
	if d.x.has("DPMS") {
		if info, err := dpms.Info(d.x.Conn).Reply(); err == nil && info.State && info.PowerLevel != dpms.DPMSModeOn {
			look.Away = true
		}
	}
	programs := d.Programs()
	if active := d.x.numbers(d.x.root, "_NET_ACTIVE_WINDOW"); len(active) > 0 && active[0] != 0 {
		w := xproto.Window(active[0])
		id := ""
		for _, p := range programs {
			if p.PID == d.pid(w) {
				id = p.ID
			}
		}
		look.Front = d.app(id, d.class(w))
	}
	for _, p := range programs {
		if p.Visible {
			look.Others = append(look.Others, p.App)
		}
	}
	return look
}

type monitor struct {
	box  image.Rectangle
	main bool
}

func (x *display11) monitors() (list []monitor) {
	if x.has("RANDR") {
		if _, err := randr.QueryVersion(x.Conn, 1, 5).Reply(); err == nil {
			if reply, err := randr.GetMonitors(x.Conn, x.root, true).Reply(); err == nil {
				for _, m := range reply.Monitors {
					if m.Width > 0 && m.Height > 0 {
						at := image.Pt(int(m.X), int(m.Y))
						list = append(list, monitor{image.Rectangle{Min: at, Max: at.Add(image.Pt(int(m.Width), int(m.Height)))}, m.Primary})
					}
				}
			}
		}
	}
	if len(list) == 0 {
		size := image.Pt(int(x.info.WidthInPixels), int(x.info.HeightInPixels))
		if g, err := xproto.GetGeometry(x.Conn, xproto.Drawable(x.root)).Reply(); err == nil {
			size = image.Pt(int(g.Width), int(g.Height))
		}
		list = []monitor{{image.Rectangle{Max: size}, true}}
	}
	for _, m := range list {
		if m.main {
			return
		}
	}
	list[0].main = true
	return
}

func (x *display11) mainMonitor() monitor {
	for _, m := range x.monitors() {
		if m.main {
			return m
		}
	}
	return monitor{}
}

// scale is how much bigger than usual the desktop draws everything.
func (x *display11) scale() float64 {
	for l := range strings.Lines(string(x.property(x.root, "RESOURCE_MANAGER"))) {
		if value, ok := strings.CutPrefix(l, "Xft.dpi:"); ok {
			if dpi, err := strconv.ParseFloat(strings.TrimSpace(value), 64); err == nil && dpi >= 96 && dpi <= 480 {
				return dpi / 96
			}
		}
	}
	return 1
}

func (d *Desk) Pictures(mainOnly bool) ([]image.Image, error) {
	var pictures []image.Image
	for _, m := range d.x.monitors() {
		if mainOnly && !m.main {
			continue
		}
		img := image.NewRGBA(image.Rectangle{Max: m.box.Size()})
		const rows = 128
		for y := 0; y < m.box.Dy(); y += rows {
			n := min(rows, m.box.Dy()-y)
			reply, err := xproto.GetImage(d.x.Conn, xproto.ImageFormatZPixmap, xproto.Drawable(d.x.root),
				int16(m.box.Min.X), int16(m.box.Min.Y+y), uint16(m.box.Dx()), uint16(n), ^uint32(0)).Reply()
			if err != nil {
				return nil, err
			}
			if len(reply.Data) < n*img.Stride {
				return nil, errors.New("the picture of the screen has another format")
			}
			to := img.Pix[y*img.Stride:]
			for i := 0; i < n*img.Stride; i += 4 {
				to[i], to[i+1], to[i+2], to[i+3] = reply.Data[i+2], reply.Data[i+1], reply.Data[i], 255
			}
		}
		pictures = append(pictures, img)
	}
	return pictures, nil
}

// ---- Windows of our own ----

// cover makes a window that no window manager touches.
func (x *display11) window(parent xproto.Window, box image.Rectangle, events uint32) (xproto.Window, error) {
	w, err := xproto.NewWindowId(x.Conn)
	if err != nil {
		return 0, err
	}
	err = xproto.CreateWindowChecked(x.Conn, xproto.WindowClassCopyFromParent, w, parent, int16(box.Min.X), int16(box.Min.Y), uint16(box.Dx()), uint16(box.Dy()), 0,
		xproto.WindowClassInputOutput, x.info.RootVisual, xproto.CwBackPixel|xproto.CwOverrideRedirect|xproto.CwEventMask, []uint32{0x0f1a2e, 1, events}).Check()
	if err == nil {
		xproto.ChangeProperty(x.Conn, xproto.PropModeReplace, w, xproto.AtomWmName, xproto.AtomString, 8, 10, []byte("ClassGuard"))
	}
	return w, err
}

// paint makes a picture the background of a window, so that the X server keeps
// drawing it by itself.
func (x *display11) paint(w xproto.Window, img *image.RGBA) {
	size := img.Bounds().Size()
	pixmap, err := xproto.NewPixmapId(x.Conn)
	if err != nil {
		return
	}
	xproto.CreatePixmap(x.Conn, x.info.RootDepth, pixmap, xproto.Drawable(w), uint16(size.X), uint16(size.Y))
	defer xproto.FreePixmap(x.Conn, pixmap)
	gc, err := xproto.NewGcontextId(x.Conn)
	if err != nil {
		return
	}
	xproto.CreateGC(x.Conn, gc, xproto.Drawable(pixmap), 0, nil)
	defer xproto.FreeGC(x.Conn, gc)
	// The server takes at most 256 KB at a time.
	rows := max(1, 200_000/img.Stride)
	for y := 0; y < size.Y; y += rows {
		n := min(rows, size.Y-y)
		part := make([]byte, n*img.Stride)
		from := img.Pix[y*img.Stride:]
		for i := 0; i < len(part); i += 4 {
			part[i], part[i+1], part[i+2], part[i+3] = from[i+2], from[i+1], from[i], 255
		}
		xproto.PutImage(x.Conn, xproto.ImageFormatZPixmap, xproto.Drawable(pixmap), gc, uint16(size.X), uint16(n), 0, int16(y), 0, x.info.RootDepth, part)
	}
	xproto.ChangeWindowAttributes(x.Conn, w, xproto.CwBackPixmap, []uint32{uint32(pixmap)})
	xproto.ClearArea(x.Conn, false, w, 0, 0, 0, 0)
}

// ---- The lock screen ----

// lockCover has its own connection, so that everything it holds is let go when
// that ends.
type lockCover struct {
	x       *display11
	mu      sync.Mutex
	screen  *agent.LockScreen
	windows []xproto.Window
	shown   []monitor
	keys    *xproto.GetKeyboardMappingReply
	first   xproto.Keycode
	again   chan struct{}
	done    chan struct{}
}

func (d *Desk) ShowLock(screen *agent.LockScreen) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.lock == nil {
		x, err := connect()
		if err != nil {
			log.Printf("lock: %v", err)
			return
		}
		l := &lockCover{x: x, screen: screen, again: make(chan struct{}, 1), done: make(chan struct{})}
		l.readKeys()
		d.lock = l
		go l.events()
		go l.run()
	}
	l := d.lock
	l.mu.Lock()
	l.screen = screen
	l.mu.Unlock()
	screen.OnChange(l.draw)
	l.draw()
}

func (l *lockCover) draw() {
	select {
	case l.again <- struct{}{}:
	default:
	}
}

func (d *Desk) HideLock() {
	d.mu.Lock()
	l := d.lock
	d.lock = nil
	d.mu.Unlock()
	if l != nil {
		close(l.done)
	}
}

func (l *lockCover) run() {
	// Also takes away the windows, and gives back the keyboard and the mouse.
	defer l.x.Close()
	tick := time.NewTicker(200 * time.Millisecond)
	defer tick.Stop()
	l.cover()
	for {
		select {
		case <-l.done:
			return
		case <-l.again:
			l.paintAll()
		case <-tick.C:
			l.stay()
		}
	}
}

func (l *lockCover) cover() {
	for _, w := range l.windows {
		xproto.DestroyWindow(l.x.Conn, w)
	}
	l.windows, l.shown = nil, l.x.monitors()
	for _, m := range l.shown {
		w, err := l.x.window(l.x.root, m.box, xproto.EventMaskButtonPress|xproto.EventMaskKeyPress)
		if err != nil {
			log.Printf("lock: %v", err)
		}
		l.windows = append(l.windows, w)
	}
	l.paintAll()
	for _, w := range l.windows {
		xproto.MapWindow(l.x.Conn, w)
	}
	l.stay()
}

func (l *lockCover) paintAll() {
	l.mu.Lock()
	screen := l.screen
	l.mu.Unlock()
	scale := l.x.scale()
	for i, m := range l.shown {
		l.x.paint(l.windows[i], screen.Draw(m.box.Size(), scale, m.main))
	}
}

// stay keeps the lock screen on top with the keyboard and the mouse, five times
// a second. Another app may hold them for a moment, such as an open menu.
func (l *lockCover) stay() {
	now := l.x.monitors()
	same := len(now) == len(l.shown)
	for i := range now {
		same = same && now[i] == l.shown[i]
	}
	if !same {
		l.cover()
		return
	}
	for i, w := range l.windows {
		xproto.ConfigureWindow(l.x.Conn, w, xproto.ConfigWindowStackMode, []uint32{xproto.StackModeAbove})
		if !l.shown[i].main {
			continue
		}
		xproto.GrabKeyboard(l.x.Conn, true, w, xproto.TimeCurrentTime, xproto.GrabModeAsync, xproto.GrabModeAsync)
		xproto.GrabPointer(l.x.Conn, true, w, xproto.EventMaskButtonPress, xproto.GrabModeAsync, xproto.GrabModeAsync, 0, 0, xproto.TimeCurrentTime)
	}
}

func (l *lockCover) readKeys() {
	setup := xproto.Setup(l.x.Conn)
	l.first = setup.MinKeycode
	l.keys, _ = xproto.GetKeyboardMapping(l.x.Conn, l.first, byte(setup.MaxKeycode-l.first+1)).Reply()
}

// typed turns a key into a character. Codes only have Latin letters and digits,
// so on another keyboard it looks for the one that the key also has.
func (l *lockCover) typed(code xproto.Keycode) rune {
	if l.keys == nil || code < l.first {
		return 0
	}
	n := int(l.keys.KeysymsPerKeycode)
	all := l.keys.Keysyms[min(len(l.keys.Keysyms), int(code-l.first)*n):]
	for _, sym := range all[:min(n, len(all))] {
		switch {
		case sym == 0xff0d || sym == 0xff8d:
			return '\r'
		case sym == 0xff08:
			return 8
		case sym >= 0xffb0 && sym <= 0xffb9: // the number pad
			return rune(sym-0xffb0) + '0'
		case sym >= '0' && sym <= '9' || sym >= 'a' && sym <= 'z' || sym == '-' || sym == ' ':
			return rune(sym)
		}
	}
	return 0
}

func (l *lockCover) events() {
	for {
		event, err := l.x.WaitForEvent()
		if event == nil && err == nil {
			return
		}
		l.mu.Lock()
		screen := l.screen
		l.mu.Unlock()
		switch e := event.(type) {
		case xproto.KeyPressEvent:
			if key := l.typed(e.Detail); key != 0 {
				screen.Key(key)
			}
		case xproto.ButtonPressEvent:
			if e.Detail == 1 {
				main := l.x.mainMonitor()
				screen.Click(image.Pt(int(e.RootX), int(e.RootY)).Sub(main.box.Min))
			}
		}
	}
}
