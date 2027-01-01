//go:build linux

package linux

import (
	"image"
	"log"
	"sync"
	"time"

	"github.com/jezek/xgb/xproto"

	"github.com/manderson20/classguard/pc-app/internal/screen"
)

// noticeWindow is a short message at the top of the screen.
type noticeWindow struct{ x *display11 }

func (d *Desk) ShowNotice(text string) {
	x, err := connect()
	if err != nil {
		log.Printf("notice: %v", err)
		return
	}
	scale, area := x.scale(), x.mainMonitor().box
	img := screen.Notice(text, scale)
	size := img.Bounds().Size()
	at := area.Min.Add(image.Pt((area.Dx()-size.X)/2, int(40*scale)))
	w, err := x.window(x.root, image.Rectangle{Min: at, Max: at.Add(size)}, xproto.EventMaskButtonPress)
	if err != nil {
		x.Close()
		return
	}
	n := &noticeWindow{x}
	d.mu.Lock()
	old := d.notice
	d.notice = n
	d.mu.Unlock()
	if old != nil {
		old.x.Close()
	}
	x.paint(w, img)
	xproto.MapWindow(x.Conn, w)
	xproto.ConfigureWindow(x.Conn, w, xproto.ConfigWindowStackMode, []uint32{xproto.StackModeAbove})
	hide := func() {
		d.mu.Lock()
		defer d.mu.Unlock()
		if d.notice == n {
			d.notice = nil
			x.Close()
		}
	}
	time.AfterFunc(8*time.Second, hide)
	go func() {
		for {
			event, err := x.WaitForEvent()
			if event == nil && err == nil {
				return
			}
			if _, ok := event.(xproto.ButtonPressEvent); ok {
				hide()
			}
		}
	}()
}

// tray is the icon in the panel, where the desktop has room for one.
type tray struct {
	desk *Desk

	mu      sync.Mutex
	x       *display11
	window  xproto.Window
	size    int
	watched bool
	about   string
}

func newTray(d *Desk) *tray {
	t := &tray{desk: d}
	go func() {
		for {
			t.keep()
			time.Sleep(10 * time.Second)
		}
	}()
	return t
}

func (d *Desk) SetIcon(watched bool, about string) {
	t := d.tray
	t.mu.Lock()
	t.watched, t.about = watched, about
	t.mu.Unlock()
	t.paint()
}

func (t *tray) paint() {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.x != nil && t.size > 0 {
		t.x.paint(t.window, screen.Icon(t.size, t.watched))
	}
}

// keep asks the panel for a place, and returns when there is none or the panel
// has gone.
func (t *tray) keep() {
	x, err := connect()
	if err != nil {
		return
	}
	defer x.Close()
	owner, err := xproto.GetSelectionOwner(x.Conn, x.atom("_NET_SYSTEM_TRAY_S0")).Reply()
	if err != nil || owner.Owner == xproto.WindowNone {
		return
	}
	w, err := x.window(x.root, image.Rect(0, 0, 22, 22), xproto.EventMaskButtonPress|xproto.EventMaskStructureNotify)
	if err != nil {
		return
	}
	info := make([]byte, 8) // version 0 of the rules, and please show it
	info[4] = 1
	xproto.ChangeProperty(x.Conn, xproto.PropModeReplace, w, x.atom("_XEMBED_INFO"), x.atom("_XEMBED_INFO"), 32, 2, info)
	event := xproto.ClientMessageEvent{Format: 32, Window: owner.Owner, Type: x.atom("_NET_SYSTEM_TRAY_OPCODE"),
		Data: xproto.ClientMessageDataUnionData32New([]uint32{0, 0, uint32(w), 0, 0})}
	xproto.SendEvent(x.Conn, false, owner.Owner, 0, string(event.Bytes()))
	t.mu.Lock()
	t.x, t.window, t.size = x, w, 22
	t.mu.Unlock()
	defer func() {
		t.mu.Lock()
		t.x = nil
		t.mu.Unlock()
	}()
	t.paint()
	for {
		event, err := x.WaitForEvent()
		if event == nil && err == nil {
			return
		}
		switch e := event.(type) {
		case xproto.ButtonPressEvent:
			t.mu.Lock()
			about := t.about
			t.mu.Unlock()
			if about != "" {
				t.desk.ShowNotice(about)
			}
		case xproto.ConfigureNotifyEvent:
			if size := int(min(e.Width, e.Height)); size > 4 && size != t.size {
				t.mu.Lock()
				t.size = min(size, 256)
				t.mu.Unlock()
				t.paint()
			}
		case xproto.DestroyNotifyEvent:
			return
		}
	}
}
