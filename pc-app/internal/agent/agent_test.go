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
	// During a lockdown test.
	minimized []int
	folders   int
	notices   []string
	icon      string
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
func (d *fakeDesk) Minimize(pid int)    { d.with(func() { d.minimized = append(d.minimized, pid) }) }
func (d *fakeDesk) CloseFolders()       { d.with(func() { d.folders++ }) }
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

// The clock is given, so that nothing has to wait.
func TestLockdownTest(t *testing.T) {
	desk := &fakeDesk{}
	a := &Agent{desk: desk, explained: map[string]time.Time{}}
	a.state.Test = &link.Test{ID: "t", Allowed: []string{"CalculatorApp.exe"}}
	app := func(pid int, id, original string, visible bool) Program {
		return Program{PID: pid, App: core.App{ID: id, Name: id}, Original: original, Visible: visible}
	}
	programs := []Program{
		app(1, "chrome.exe", "chrome.exe", true), app(2, "notepad.exe", "notepad.exe", true), app(3, "calculatorapp.exe", "", true),
		app(4, "explorer.exe", "explorer.exe", true), app(5, "discord.exe", "", false), app(6, "chrome.exe", "notes.exe", true),
	}
	start := time.Now()
	at := func(seconds int) { a.closeForTest(programs, start.Add(time.Duration(seconds)*time.Second)) }
	check := func(what string, asked, minimized, killed []int, notices int) {
		t.Helper()
		if !slices.Equal(desk.asked, asked) || !slices.Equal(desk.minimized, minimized) || !slices.Equal(desk.killed, killed) || len(desk.notices) != notices {
			t.Errorf("%s: asked %v, minimized %v, killed %v, said %v", what, desk.asked, desk.minimized, desk.killed, desk.notices)
		}
	}
	at(0)
	at(9)
	check("time to save", nil, nil, nil, 1)
	at(10)
	at(20)
	check("asked once", []int{2, 6}, nil, nil, 1)
	// Discord comes back from the tray, and something new opens.
	programs[4].Visible = true
	programs = append(programs, app(7, "game.exe", "", true))
	at(24)
	check("new apps end at once", []int{2, 6, 5}, nil, []int{7}, 2)
	programs = programs[:6]
	at(26)
	check("unsaved work is kept", []int{2, 6, 5}, []int{2, 6}, []int{7}, 2)
	// Another test gives time to save again.
	a.state.Test = &link.Test{ID: "u"}
	at(30)
	check("next test", []int{2, 6, 5}, []int{2, 6}, []int{7}, 3)
	if desk.folders == 0 {
		t.Error("folders stay open")
	}
}

func TestBlockedWhileStarting(t *testing.T) {
	desk := &fakeDesk{programs: []Program{{PID: 1, App: core.App{ID: "game", Name: "Game"}}}}
	a := &Agent{desk: desk, explained: map[string]time.Time{}, closing: map[int]closing{}, blockedAt: time.Now()}
	a.state.Blocked = []string{"game"}
	a.closeBlocked()
	desk.programs[0].Visible = true
	a.closeBlocked()
	a.closeBlocked()
	if !slices.Equal(desk.asked, []int{1, 1}) || desk.killed != nil {
		t.Errorf("asked %v, killed %v", desk.asked, desk.killed)
	}
}
