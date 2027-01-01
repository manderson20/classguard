package agent

import (
	"image"
	"io"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/manderson20/classguard/pc-app/internal/core"
	"github.com/manderson20/classguard/pc-app/internal/link"
)

// fakeDesk notes what happens to it.
type fakeDesk struct {
	mu       sync.Mutex
	programs []Program
	exam     bool
	lock     *LockScreen
	asked    []int
	killed   []int
	notices  []string
	icon     string
}

func (d *fakeDesk) with(do func()) { d.mu.Lock(); defer d.mu.Unlock(); do() }

func (d *fakeDesk) Look() link.Look { return link.Look{Front: core.App{ID: "notes", Name: "Notes"}} }
func (d *fakeDesk) Programs() (p []Program) {
	d.with(func() { p = slices.Clone(d.programs) })
	return
}
func (d *fakeDesk) HasChrome() bool     { return true }
func (d *fakeDesk) InExam() (on bool)   { d.with(func() { on = d.exam }); return }
func (d *fakeDesk) AskToClose(pid int)  { d.with(func() { d.asked = append(d.asked, pid) }) }
func (d *fakeDesk) Kill(pid int)        { d.with(func() { d.killed = append(d.killed, pid) }) }
func (d *fakeDesk) ShowNotice(t string) { d.with(func() { d.notices = append(d.notices, t) }) }
func (d *fakeDesk) ShowLock(s *LockScreen) {
	s.Draw(image.Pt(1366, 768), 1, true)
	d.with(func() { d.lock = s })
}
func (d *fakeDesk) HideLock()                    { d.with(func() { d.lock = nil }) }
func (d *fakeDesk) SetIcon(_ bool, about string) { d.with(func() { d.icon = about }) }
func (d *fakeDesk) Problem() string              { return "" }
func (d *fakeDesk) Pictures(bool) ([]image.Image, error) {
	return []image.Image{image.NewRGBA(image.Rect(0, 0, 3000, 1000)), image.NewRGBA(image.Rect(0, 0, 800, 600))}, nil
}

func wait(t *testing.T, what string, is func() bool) {
	t.Helper()
	for end := time.Now().Add(4 * time.Second); !is(); time.Sleep(10 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatal("never: " + what)
		}
	}
}

func TestAgent(t *testing.T) {
	desk := &fakeDesk{programs: []Program{
		{PID: 1, App: core.App{ID: "game.exe", Name: "Game"}, Visible: true},
		{PID: 2, App: core.App{ID: "renamed.exe", Name: "Renamed"}, Original: "game.exe"},
		{PID: 3, App: core.App{ID: "firefox.exe", Name: "Firefox"}, Visible: true},
		{PID: 4, App: core.App{ID: "msedge.exe", Name: "Edge"}},
		{PID: 5, App: core.App{ID: "explorer.exe", Name: "Explorer"}, Visible: true},
	}}
	toAgent, service := io.Pipe()
	fromAgent, out := io.Pipe()
	got := make(chan link.ToService, 100)
	go link.Read(fromAgent, func(m link.ToService) {
		if m.Look == nil {
			got <- m
		}
	})
	done := make(chan error)
	go func() { done <- Run(desk, toAgent, out) }()
	tell := link.NewWriter(service)
	locked := func() (s *LockScreen) { desk.with(func() { s = desk.lock }); return }

	// A lock, a wrong code and the button.
	state := link.State{About: "about", Lock: &core.Lock{ID: "7", By: "Terry"}}
	tell.Send(link.ToAgent{State: &state})
	wait(t, "locked", func() bool { return locked() != nil })
	s := locked()
	s.Key('x') // nothing to type in yet
	button := s.parts[len(s.parts)-1]
	s.Click(button.Box.Min.Add(image.Pt(3, 3)))
	for _, r := range "ab1\bc\r" {
		s.Key(r)
	}
	if m := <-got; m.Code == nil || *m.Code != (link.Code{Code: "abc", Lock: "7"}) {
		t.Fatalf("%+v", m.Code)
	}
	tell.Send(link.ToAgent{Code: &link.CodeResult{}})
	wait(t, "note", func() bool { s.mu.Lock(); defer s.mu.Unlock(); return strings.Contains(s.lock.Note, "didn't work") })

	// A test, and the end of the lock.
	desk.with(func() { desk.exam = true })
	wait(t, "out of the way of a test", func() bool { return locked() == nil })
	desk.with(func() { desk.exam = false })
	wait(t, "back after the test", func() bool { return locked() != nil })
	state.Lock = nil
	tell.Send(link.ToAgent{State: &state})
	wait(t, "unlocked", func() bool { return locked() == nil })

	// Blocked apps and browsers.
	state.Blocked, state.ChromeOnly = []string{"game.exe"}, true
	tell.Send(link.ToAgent{State: &state})
	time.Sleep(1500 * time.Millisecond)
	desk.with(func() {
		if !slices.Equal(desk.asked, []int{1, 2, 3}) || len(desk.notices) != 2 {
			t.Errorf("closed %v, said %v", desk.asked, desk.notices)
		}
	})

	// An app that is opened later is closed at once, and a helper of one that is
	// closing is not.
	desk.with(func() {
		desk.programs = append(desk.programs, Program{PID: 6, App: core.App{ID: "game.exe", Name: "Game"}})
	})
	time.Sleep(2200 * time.Millisecond)
	desk.with(func() {
		if len(desk.killed) != 0 {
			t.Errorf("no time to save: %v", desk.killed)
		}
		desk.programs = desk.programs[3:5]
	})
	time.Sleep(1200 * time.Millisecond)
	desk.with(func() {
		desk.programs = append(desk.programs, Program{PID: 7, App: core.App{ID: "game.exe", Name: "Game"}, Visible: true})
	})
	wait(t, "closed at once", func() (on bool) { desk.with(func() { on = slices.Equal(desk.killed, []int{7}) }); return })
	desk.with(func() {
		desk.programs = append(desk.programs[:2], Program{PID: 1, App: core.App{ID: "notes.exe"}, Visible: true}, Program{PID: 9, App: core.App{ID: "notes.exe"}, Visible: true}, Program{PID: 8, App: core.App{ID: "chrome.exe"}, Visible: true})
	})

	// What teachers ask for.
	tell.Send(link.ToAgent{Apps: true})
	if m := <-got; m.Apps == nil || len(*m.Apps) != 2 {
		t.Errorf("%+v", m)
	}
	tell.Send(link.ToAgent{Screen: "full"})
	m := <-got
	img, _, err := image.DecodeConfig(strings.NewReader(string(m.JPEG)))
	if err != nil || img.Width != 2000 || img.Height != 600 || m.Size != "full" {
		t.Errorf("%+v %v", img, err)
	}
	wait(t, "icon", func() (on bool) {
		desk.with(func() { on = strings.HasPrefix(desk.icon, "Your teacher can see") })
		return
	})

	service.Close()
	if err := <-done; err != nil {
		t.Error(err)
	}
}
