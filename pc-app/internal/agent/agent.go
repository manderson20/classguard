// Package agent is the half of ClassGuard on the screen of whoever is signed in:
// it shows the lock screen, closes blocked apps, takes the picture a teacher asks
// for and looks at which app is in front. The service tells it what to do.
package agent

import (
	"bytes"
	"fmt"
	"image"
	"image/jpeg"
	"io"
	"log"
	"slices"
	"strings"
	"sync"
	"time"

	xdraw "golang.org/x/image/draw"

	"github.com/manderson20/classguard/pc-app/internal/core"
	"github.com/manderson20/classguard/pc-app/internal/link"
	"github.com/manderson20/classguard/pc-app/internal/screen"
)

// Program is one running program.
type Program struct {
	PID int
	core.App
	// The name it was built with, if that is known.
	Original string
	// It has a window that someone can see.
	Visible bool
}

func (p Program) names() []string { return []string{p.ID, p.Original} }

// Desk is one person's screen, on Windows or Linux.
type Desk interface {
	// What is on the screen. Front is empty when that isn't known.
	Look() link.Look
	// Every program of this person, and not of the system.
	Programs() []Program
	HasChrome() bool
	// A test in Safe Exam Browser is going on.
	InExam() bool
	AskToClose(pid int)
	Kill(pid int)
	// Out of sight, with everything in it still open.
	Minimize(pid int)
	// The windows of the file manager that is also the desktop.
	CloseFolders()
	// One picture for each display, from left to right, or only the main one.
	Pictures(mainOnly bool) ([]image.Image, error)
	// ShowLock covers every display until HideLock. It can be called again.
	ShowLock(*LockScreen)
	HideLock()
	ShowNotice(text string)
	SetIcon(watched bool, about string)
	// Something that keeps ClassGuard from working here, or "".
	Problem() string
}

const (
	// How long a blocked app has to save and close by itself.
	graceTime = 15 * time.Second
	// How long a student has to save after a lockdown test starts, before other
	// apps are asked to close.
	testWarning = 10 * time.Second
	// How long after the last picture the icon goes on showing an eye.
	watchedFor = 15 * time.Second
)

type closing struct {
	id    string
	asked time.Time
	// Whether it had a window by then. Without one, asking does nothing.
	visible bool
}

type Agent struct {
	desk    Desk
	service *link.Writer

	mu      sync.Mutex
	state   link.State
	screen  *LockScreen
	watched time.Time
	iconWas string
	closing map[int]closing
	// When what is blocked last changed. An app that is opened later than that
	// gets no time to save.
	blockedAt time.Time
	explained map[string]time.Time
	test      *test
}

// test is a lockdown test that goes on.
type test struct {
	id      string
	started time.Time
	// What ran when it started. These apps can have unsaved work in them, so they
	// are never ended, only closed or minimized.
	before map[int]bool
	asked  map[int]time.Time
}

// Run works until the service is gone.
func Run(desk Desk, in io.Reader, out io.Writer) error {
	a := &Agent{desk: desk, service: link.NewWriter(out), closing: map[int]closing{}, explained: map[string]time.Time{}}
	// Left over from an agent that was ended.
	desk.HideLock()
	done := make(chan struct{})
	defer close(done)
	go a.every(time.Second, done, a.update)
	go a.every(core.LookEvery, done, a.look)
	pictures := make(chan string, 1)
	defer close(pictures)
	go func() {
		for size := range pictures {
			a.sendPicture(size)
		}
	}()
	err := link.Read(in, func(m link.ToAgent) {
		if m.State != nil {
			a.mu.Lock()
			if !slices.Equal(a.state.Blocked, m.State.Blocked) || a.state.ChromeOnly != m.State.ChromeOnly {
				a.blockedAt = time.Now()
			}
			a.state = *m.State
			a.mu.Unlock()
			a.update()
		}
		if m.Code != nil {
			a.codeResult(*m.Code)
		}
		if m.Notice != "" {
			desk.ShowNotice(m.Notice)
		}
		if m.Apps {
			go a.sendApps()
		}
		if m.Screen != "" {
			a.mu.Lock()
			a.watched = time.Now()
			a.mu.Unlock()
			a.update()
			select {
			case pictures <- m.Screen:
			default: // One is on its way already.
			}
		}
	})
	desk.HideLock()
	return err
}

func (a *Agent) every(d time.Duration, done chan struct{}, do func()) {
	tick := time.NewTicker(d)
	defer tick.Stop()
	do()
	for {
		select {
		case <-done:
			return
		case <-tick.C:
			do()
		}
	}
}

func (a *Agent) look() {
	look := a.desk.Look()
	a.mu.Lock()
	if a.screen != nil {
		// ClassGuard itself is in front.
		look.Away = true
	}
	a.mu.Unlock()
	problem := a.desk.Problem()
	if err := a.service.Send(link.ToService{Look: &look, Problem: &problem}); err != nil {
		log.Printf("look: %v", err)
	}
}

// update makes the screen match what should be on. It runs every second.
func (a *Agent) update() {
	a.mu.Lock()
	defer a.mu.Unlock()
	lock := a.state.Lock
	if lock != nil && a.desk.InExam() {
		lock = nil
	}
	switch {
	case lock == nil && a.screen != nil:
		a.screen = nil
		a.desk.HideLock()
	case lock != nil && (a.screen == nil || a.screen.id != lock.ID):
		id := lock.ID
		a.screen = NewLockScreen(screen.Lock{By: lock.By, Message: lock.Message}, func(code string) {
			if err := a.service.Send(link.ToService{Code: &link.Code{Code: code, Lock: id}}); err != nil {
				log.Printf("code: %v", err)
			}
		})
		a.screen.id = id
		a.desk.ShowLock(a.screen)
	}
	watched := time.Since(a.watched) < watchedFor
	icon := a.state.About
	if watched {
		icon = "Your teacher can see this screen right now. " + icon
	}
	if icon != a.iconWas && a.state.About != "" {
		a.iconWas = icon
		a.desk.SetIcon(watched, icon)
	}
	a.closeBlocked()
}

func (a *Agent) closeBlocked() {
	if a.state.Test == nil {
		a.test = nil
	}
	if len(a.state.Blocked) == 0 && !a.state.ChromeOnly && a.state.Test == nil {
		clear(a.closing)
		return
	}
	now := time.Now()
	// Without Chrome, a student would have no browser left, and no test.
	chrome := a.desk.HasChrome()
	programs := a.desk.Programs()
	if a.state.Test != nil && chrome && !a.desk.InExam() {
		a.closeForTest(programs, now)
	}
	// A test closes other browsers too.
	chromeOnly := a.state.ChromeOnly && a.state.Test == nil && chrome
	running := map[int]bool{}
	for _, p := range programs {
		running[p.PID] = true
		names := p.names()
		blocked := core.IsBlocked(a.state.Blocked, names...)
		// Browsers also run hidden, for other apps. Those are left alone.
		if !blocked && !(chromeOnly && p.Visible && core.IsOtherBrowser(names...)) {
			delete(a.closing, p.PID)
			continue
		}
		this, known := a.closing[p.PID]
		switch {
		case !known:
			// Ask first, so that the student can save, then insist.
			a.closing[p.PID] = closing{p.ID, now, p.Visible}
			if open := a.askedToClose(p.ID, p.PID); now.Sub(a.blockedAt) < 3*time.Second || !open.IsZero() {
				if !open.IsZero() {
					a.closing[p.PID] = closing{p.ID, open, p.Visible}
				}
				a.desk.AskToClose(p.PID)
			} else {
				a.desk.Kill(p.PID)
			}
			if p.Visible && now.Sub(a.explained[p.ID]) > 10*time.Second {
				a.explained[p.ID] = now
				text := p.Name + " is blocked by your teacher right now."
				if !blocked {
					text = "Your school allows only Google Chrome, so " + p.Name + " was closed."
				}
				a.desk.ShowNotice(text)
			}
		case now.Sub(this.asked) > graceTime:
			a.desk.Kill(p.PID)
		case p.Visible && !this.visible:
			// It was only starting, and had no window yet that could be asked.
			this.visible = true
			a.closing[p.PID] = this
			a.desk.AskToClose(p.PID)
		}
	}
	for pid := range a.closing {
		if !running[pid] {
			delete(a.closing, pid)
		}
	}
}

// closeForTest leaves only Chrome and the apps that the school allows.
func (a *Agent) closeForTest(programs []Program, now time.Time) {
	var open []Program
	for _, p := range programs {
		if p.Visible && core.ClosesInTest(a.state.Test.Allowed, p.ID, p.Original) {
			open = append(open, p)
		}
	}
	if a.test == nil || a.test.id != a.state.Test.ID {
		a.test = &test{id: a.state.Test.ID, started: now, before: map[int]bool{}, asked: map[int]time.Time{}}
		for _, p := range programs {
			a.test.before[p.PID] = true
		}
		if len(open) > 0 {
			a.desk.ShowNotice(fmt.Sprintf("Your test is starting. Your other apps close in %d seconds, so save your work now.", testWarning/time.Second))
		}
	}
	if now.Sub(a.test.started) < testWarning {
		return
	}
	a.desk.CloseFolders()
	for _, p := range open {
		asked, known := a.test.asked[p.PID]
		switch {
		case !a.test.before[p.PID]:
			a.desk.Kill(p.PID)
			if now.Sub(a.explained[p.ID]) > 10*time.Second {
				a.explained[p.ID] = now
				a.desk.ShowNotice(p.Name + " can't be open during your test.")
			}
		case !known:
			a.test.asked[p.PID] = now
			a.desk.AskToClose(p.PID)
		case now.Sub(asked) > graceTime:
			// It may be asking what to do with unsaved work. That can wait.
			a.desk.Minimize(p.PID)
		}
	}
}

// askedToClose says since when another process of the same app is closing.
func (a *Agent) askedToClose(id string, not int) time.Time {
	for pid, c := range a.closing {
		if c.id == id && pid != not && time.Since(c.asked) < graceTime {
			return c.asked
		}
	}
	return time.Time{}
}

func (a *Agent) codeResult(r link.CodeResult) {
	a.mu.Lock()
	s := a.screen
	a.mu.Unlock()
	if s == nil || r.OK {
		return
	}
	if r.Wait {
		s.say("Too many wrong codes. Wait a minute, then try again.")
	} else {
		s.say("That code didn't work. Check it and try again.")
	}
}

func (a *Agent) sendApps() {
	apps, seen := []core.App{}, map[string]bool{}
	for _, p := range a.desk.Programs() {
		if p.Visible && !seen[p.ID] && core.CanBlock(p.ID) {
			seen[p.ID] = true
			apps = append(apps, p.App)
		}
	}
	if err := a.service.Send(link.ToService{Apps: &apps}); err != nil {
		log.Printf("apps: %v", err)
	}
}

func (a *Agent) sendPicture(size string) {
	pictures, err := a.desk.Pictures(size == "thumb")
	if err != nil || len(pictures) == 0 {
		log.Printf("picture: %v", err)
		return
	}
	data, err := encode(pictures, size == "thumb")
	if err == nil {
		err = a.service.Send(link.ToService{JPEG: data, Size: size})
	}
	if err != nil {
		log.Printf("picture: %v", err)
	}
}

// encode puts all displays side by side. The sizes are those of the Mac app.
func encode(pictures []image.Image, thumb bool) ([]byte, error) {
	widest := 1600
	if thumb {
		widest = 480
	} else if len(pictures) > 1 {
		widest = 1200
	}
	var boxes []image.Rectangle
	total := image.Point{}
	for _, p := range pictures {
		size := p.Bounds().Size()
		if size.X > widest {
			size = image.Pt(widest, max(1, size.Y*widest/size.X))
		}
		boxes = append(boxes, image.Rect(total.X, 0, total.X+size.X, size.Y))
		total = image.Pt(total.X+size.X, max(total.Y, size.Y))
	}
	all := image.NewRGBA(image.Rectangle{Max: total})
	for i, p := range pictures {
		xdraw.ApproxBiLinear.Scale(all, boxes[i], p, p.Bounds(), xdraw.Src, nil)
	}
	for i := 3; i < len(all.Pix); i += 4 {
		all.Pix[i] = 255
	}
	var out bytes.Buffer
	err := jpeg.Encode(&out, all, &jpeg.Options{Quality: 60})
	return out.Bytes(), err
}

// LockScreen is the lock screen with what is being typed in it. The desk shows
// it, and passes on keys and clicks.
type LockScreen struct {
	id    string
	mu    sync.Mutex
	lock  screen.Lock
	typed []rune
	parts []screen.Part
	try   func(code string)
	// Set by the desk, to draw it again.
	changed func()
}

func NewLockScreen(lock screen.Lock, try func(string)) *LockScreen {
	return &LockScreen{lock: lock, try: try, changed: func() {}}
}

func (s *LockScreen) OnChange(changed func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.changed = changed
}

// UseKeys draws a keyboard too, when a code is asked for.
func (s *LockScreen) UseKeys(on bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.lock.Keys = on
}

func (s *LockScreen) Draw(size image.Point, scale float64, main bool) *image.RGBA {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.lock.Typed = len(s.typed)
	img, parts := s.lock.Draw(size, scale, main)
	if main {
		s.parts = parts
	}
	return img
}

func (s *LockScreen) say(note string) { s.do(func() { s.lock.Note = note }) }

func (s *LockScreen) do(change func()) {
	s.mu.Lock()
	change()
	changed := s.changed
	s.mu.Unlock()
	changed()
}

// Key takes a typed character, 8 for Backspace and 13 for Enter.
func (s *LockScreen) Key(key rune) {
	code := ""
	s.do(func() {
		switch {
		case !s.lock.Open:
			// Enter presses the only button.
			s.lock.Open = key == '\r' || key == '\n'
		case key == '\r' || key == '\n':
			code = string(s.typed)
			if strings.TrimSpace(code) != "" {
				s.lock.Note = "Checking…"
			}
			s.typed = nil
		case key == 8 && len(s.typed) > 0:
			s.typed = s.typed[:len(s.typed)-1]
		case key >= ' ' && key != 127 && len(s.typed) < 40:
			s.typed = append(s.typed, key)
		}
	})
	if strings.TrimSpace(code) != "" {
		s.try(code)
	}
}

// Click takes a place on the main display.
func (s *LockScreen) Click(at image.Point) {
	s.mu.Lock()
	name := ""
	for _, p := range s.parts {
		if at.In(p.Box) {
			name = p.Name
		}
	}
	s.mu.Unlock()
	switch {
	case name == "button":
		s.Key('\r')
	case name == "key ⌫":
		s.Key(8)
	case strings.HasPrefix(name, "key "):
		s.Key([]rune(name)[4])
	}
}
