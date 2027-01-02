// Package service is the half of ClassGuard that runs all the time. It talks to
// the server, counts app use, checks override codes and starts the agent on the
// screen of whoever is signed in. Students can't stop it or read its files.
package service

import (
	"context"
	"encoding/base64"
	"errors"
	"io"
	"log"
	"maps"
	"math/rand/v2"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/manderson20/classguard/pc-app/internal"
	"github.com/manderson20/classguard/pc-app/internal/core"
	"github.com/manderson20/classguard/pc-app/internal/link"
)

// Session is the person at the screen.
type Session struct {
	// Windows or Linux's own number for it.
	ID   string
	User string
	// The address they signed in with, if the PC knows one.
	Email string
	// Nothing covers, closes or restricts anything for an administrator of the PC.
	Administrator bool
	// Why ClassGuard can't work on this person's screen.
	Problem string
}

// Host is the computer.
type Host interface {
	Serial() string
	Name() string
	// "windows" or "linux", and what it is called.
	System() (kind, version string)
	Uptime() time.Duration
	// nil: nobody is at the screen.
	Session() *Session
	// StartAgent puts the agent on that screen. Closing it ends the agent.
	StartAgent(*Session) (io.ReadWriteCloser, error)
	// Changed hears about people signing in and out. It may say so too often.
	Changed() <-chan struct{}
}

type Service struct {
	host   Host
	folder string
	server *server
	serial string

	mu       sync.Mutex
	session  *Session
	agent    *link.Writer
	control  core.Control
	codes    *core.StaffCodes
	tries    core.CodeTries
	logs     map[string]*core.AppUseLog // by who was signed in
	reports  []core.OverrideReport
	lastLook time.Time
	problem  string
	update   core.UpdateState
	// The last state that the agent got.
	sent string

	checkNow chan struct{}
	askAgain context.CancelFunc
}

// ErrRestart asks whatever runs the service to start it again, after an update.
var ErrRestart = errors.New("restart")

func (s *Service) path(name string) string { return filepath.Join(s.folder, name) }

func New(host Host, folder string) (*Service, error) {
	config, err := LoadConfig(folder)
	if err != nil {
		return nil, err
	}
	key, err := DeviceKey(folder)
	if err != nil {
		return nil, err
	}
	s := &Service{
		host: host, folder: folder, serial: host.Serial(), server: &server{config: config, deviceKey: key},
		logs: map[string]*core.AppUseLog{}, checkNow: make(chan struct{}, 1), askAgain: func() {},
	}
	if s.serial == "" {
		return nil, errors.New("this PC has no serial number or ID")
	}
	for name, into := range map[string]any{"app-use.json": &s.logs, "overrides.json": &s.reports, "update.json": &s.update} {
		_ = load(s.path(name), into) // Nothing there yet, or not readable: start again.
	}
	maps.DeleteFunc(s.logs, func(_ string, l *core.AppUseLog) bool { return l == nil })
	return s, nil
}

// Run works until ctx ends, or returns ErrRestart.
func (s *Service) Run(ctx context.Context) error {
	if err := s.startedAfterUpdate(); err != nil {
		return err
	}
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	var wait sync.WaitGroup
	wait.Go(func() { s.watchSession(ctx) })
	wait.Go(func() { s.keepAsking(ctx) })
	wait.Go(func() {
		for {
			s.checkIn(ctx)
			if err := s.updateIfDue(ctx); err != nil {
				cancel(err)
				return
			}
			select {
			case <-ctx.Done():
				return
			case <-s.checkNow:
			case <-time.After(time.Minute):
			}
		}
	})
	wait.Wait()
	s.mu.Lock()
	s.saveAppUse()
	s.mu.Unlock()
	if errors.Is(context.Cause(ctx), ErrRestart) {
		return ErrRestart
	}
	return nil
}

func (s *Service) checkInSoon() {
	select {
	case s.checkNow <- struct{}{}:
	default:
	}
}

// ---- The person at the screen ----

func (s *Service) watchSession(ctx context.Context) {
	var stop func()
	defer func() {
		if stop != nil {
			stop()
		}
	}()
	tick := time.NewTicker(2 * time.Second)
	defer tick.Stop()
	for ctx.Err() == nil {
		now := s.host.Session()
		s.mu.Lock()
		changed := (now == nil) != (s.session == nil) || now != nil && *now != *s.session
		if changed {
			s.session = now
			// What was on was for someone else.
			s.control, s.tries, s.problem, s.lastLook = core.Control{}, core.CodeTries{}, "", time.Time{}
			if now != nil {
				s.problem = now.Problem
			}
			s.saveAppUse()
		}
		s.mu.Unlock()
		if changed {
			if stop != nil {
				stop()
				stop = nil
			}
			if now != nil && now.Problem == "" {
				stop = s.keepAgent(ctx, *now)
			}
			s.checkInSoon()
		}
		select {
		case <-ctx.Done():
		case <-tick.C:
		case <-s.host.Changed():
		}
	}
}

// keepAgent keeps an agent running for this person, also when someone ends it.
func (s *Service) keepAgent(ctx context.Context, session Session) (stop func()) {
	ctx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)
		failures := 0
		for ctx.Err() == nil {
			began := time.Now()
			if err := s.runAgent(ctx, &session); err != nil && ctx.Err() == nil {
				log.Printf("agent: %v", err)
			}
			if failures++; time.Since(began) > time.Minute {
				failures = 0
			}
			select {
			case <-ctx.Done():
			case <-time.After(min(time.Duration(failures)*500*time.Millisecond, 15*time.Second)):
			}
		}
	}()
	return func() { cancel(); <-done }
}

func (s *Service) runAgent(ctx context.Context, session *Session) error {
	pipe, err := s.host.StartAgent(session)
	if err != nil {
		return err
	}
	var once sync.Once
	end := func() { once.Do(func() { pipe.Close() }) }
	defer end()
	defer context.AfterFunc(ctx, end)()
	agent := link.NewWriter(pipe)
	s.mu.Lock()
	s.agent, s.sent = agent, ""
	s.tellAgent()
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		if s.agent == agent {
			s.agent = nil
		}
		s.mu.Unlock()
	}()
	return link.Read(pipe, func(m link.ToService) { s.fromAgent(ctx, session, m) })
}

// tellAgent sends what should be on, if that changed. Call it with mu held.
func (s *Service) tellAgent() {
	if s.agent == nil || s.session == nil {
		return
	}
	now := time.Now()
	state := link.State{Blocked: []string{}, About: s.about()}
	if !s.session.Administrator {
		state.Lock, state.ChromeOnly, state.Blocked = s.control.Lock(now), s.control.ChromeOnly, s.control.Blocked(now)
		slices.Sort(state.Blocked)
		if test := s.control.Test(now); test != nil {
			state.Test = &link.Test{ID: test.ID, Allowed: test.Allowed}
		}
	}
	if this := fingerprint(state); this != s.sent {
		if s.agent.Send(link.ToAgent{State: &state}) == nil {
			s.sent = this
		}
	}
}

func (s *Service) about() string {
	about := "ClassGuard is on. During class, teachers can see this screen and lock it."
	if l := s.logs[s.session.User]; l != nil && l.Rule.Record {
		about += " Your school can also see which apps are used, and when."
	}
	return about
}

func (s *Service) fromAgent(ctx context.Context, session *Session, m link.ToService) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.session == nil || *s.session != *session {
		return
	}
	if m.Problem != nil && *m.Problem != s.problem {
		s.problem = *m.Problem
		s.checkInSoon()
	}
	if m.Look != nil {
		s.look(*m.Look)
		// A lock or a block may have run out.
		s.tellAgent()
	}
	if m.Code != nil {
		// Checking one takes a moment, on purpose.
		go s.tryCode(*m.Code)
	}
	if m.JPEG != nil || m.Apps != nil {
		reply := map[string]any{"serial_number": s.serial, "console_user": session.User}
		if m.JPEG != nil {
			reply["screen"] = map[string]string{"data_url": "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(m.JPEG), "size": m.Size}
		}
		if m.Apps != nil {
			reply["apps"] = *m.Apps
		}
		go func() {
			if err := s.server.post(ctx, "reply", 15*time.Second, reply, nil); err != nil {
				log.Printf("reply: %v", err)
			}
		}()
	}
}

func (s *Service) look(l link.Look) {
	now := time.Now()
	elapsed := now.Sub(s.lastLook)
	first := s.lastLook.IsZero()
	s.lastLook = now
	use := s.logs[s.session.User]
	if first || use == nil || l.Away || !use.Limits.InUse(time.Duration(l.Idle*float64(time.Second)), l.KeptOn) {
		return
	}
	use.Look(now, l.Front, l.Others, elapsed)
}

// ---- Override codes ----

func (s *Service) tryCode(typed link.Code) {
	s.mu.Lock()
	codes, now := s.codes, time.Now()
	waiting := s.tries.MustWait(now)
	lock := s.control.Lock(now)
	s.mu.Unlock()
	if lock == nil || lock.ID != typed.Lock {
		return
	}
	hash := ""
	if !waiting {
		hash = codes.Match(typed.Code, s.serial)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if !waiting {
		s.tries.Add(hash != "", now)
		// Enough for weeks without a connection, and not without end.
		report := core.NewOverrideReport(s.serial, lock.ID, hash, now)
		if s.session != nil {
			report.User, report.Email = s.session.User, s.session.Email
		}
		s.reports = append(s.reports[max(0, len(s.reports)-499):], report)
		if err := save(s.path("overrides.json"), s.reports); err != nil {
			log.Printf("overrides: %v", err)
		}
		s.checkInSoon()
	}
	if hash != "" {
		s.control.EndLock(lock.ID)
	}
	if s.agent != nil {
		_ = s.agent.Send(link.ToAgent{Code: &link.CodeResult{OK: hash != "", Wait: waiting || s.tries.MustWait(now)}})
	}
	s.tellAgent()
}

// sendReports tells the server about every code that was typed.
func (s *Service) sendReports(ctx context.Context) {
	for {
		s.mu.Lock()
		if len(s.reports) == 0 {
			s.mu.Unlock()
			return
		}
		next := s.reports[0]
		s.mu.Unlock()
		err := s.server.post(ctx, "override", 15*time.Second, next, nil)
		// The server can't read this one, so it must not hold up the rest.
		if err != nil && err != statusError(400) {
			return
		}
		s.mu.Lock()
		s.reports = slices.DeleteFunc(s.reports, func(r core.OverrideReport) bool { return r.ID == next.ID })
		_ = save(s.path("overrides.json"), s.reports)
		s.mu.Unlock()
	}
}

// ---- The server ----

type checkIn struct {
	Serial        string            `json:"serial_number"`
	System        string            `json:"system"`
	ComputerName  string            `json:"computer_name"`
	OSVersion     string            `json:"os_version"`
	AppVersion    string            `json:"app_version"`
	ConsoleUser   string            `json:"console_user"`
	Email         string            `json:"email"`
	Administrator bool              `json:"administrator"`
	Uptime        int               `json:"uptime_seconds"`
	Problem       string            `json:"problem"`
	UpdateError   string            `json:"update_error"`
	AppUse        *core.AppUseBatch `json:"app_use"`
	// Who that batch is about, which can be someone who signed out.
	AppUseUser  string `json:"app_use_user"`
	AppUseEmail string `json:"app_use_email"`
}

type settings struct {
	Codes    *core.StaffCodes  `json:"staff_codes"`
	Record   bool              `json:"record_app_use"`
	Hours    *[]core.SchoolDay `json:"app_use_hours"`
	Received string            `json:"app_use_received"`
	Idle     *float64          `json:"idle_limit"`
	Watching *float64          `json:"watching_limit"`
	Time     *float64          `json:"server_time"`
}

// nextAppUse picks one person's log. One that is on its way goes first, because
// the server only knows the number of the last batch.
func (s *Service) nextAppUse(now time.Time) (string, *core.AppUseBatch) {
	users := slices.Sorted(maps.Keys(s.logs))
	rank := func(u string) int {
		switch {
		case s.logs[u].Sending != nil:
			return 0
		case s.session != nil && u == s.session.User:
			return 2
		}
		return 1
	}
	slices.SortStableFunc(users, func(a, b string) int { return rank(a) - rank(b) })
	for _, user := range users {
		if batch := s.logs[user].Next(now, core.NewID); batch != nil {
			return user, batch
		}
		if s.session == nil || user != s.session.User {
			if use := s.logs[user]; use.Timeline.Current == nil && use.Active.Current == nil {
				delete(s.logs, user)
			}
		}
	}
	return "", nil
}

func (s *Service) saveAppUse() {
	if err := save(s.path("app-use.json"), s.logs); err != nil {
		log.Printf("app use: %v", err)
	}
}

func (s *Service) checkIn(ctx context.Context) {
	kind, version := s.host.System()
	body := checkIn{
		Serial: s.serial, System: kind, ComputerName: s.host.Name(), OSVersion: version, AppVersion: internal.Version,
		Uptime: int(s.host.Uptime().Seconds()),
	}
	s.mu.Lock()
	began := time.Now()
	if s.session != nil {
		body.ConsoleUser, body.Email, body.Administrator = s.session.User, s.session.Email, s.session.Administrator
		if s.logs[body.ConsoleUser] == nil {
			s.logs[body.ConsoleUser] = core.NewAppUseLog(body.ConsoleUser)
		}
		s.logs[body.ConsoleUser].Email = s.session.Email
	}
	body.Problem, body.UpdateError = s.problem, s.update.Error
	body.AppUseUser, body.AppUse = s.nextAppUse(began)
	if body.AppUse != nil {
		body.AppUseEmail = s.logs[body.AppUseUser].Email
	}
	s.saveAppUse() // with its number, in case this PC restarts before the answer
	s.mu.Unlock()

	var answer settings
	if err := s.server.post(ctx, "check-in", 15*time.Second, body, &answer); err != nil {
		// Keep the last settings: losing Wi-Fi must not change anything.
		log.Printf("check-in: %v", err)
		return
	}
	s.mu.Lock()
	now := time.Now()
	if answer.Codes != nil {
		s.codes = answer.Codes
	}
	offset := core.ClockOffset(answer.Time, now)
	if use := s.logs[body.AppUseUser]; use != nil && body.AppUse != nil {
		use.Apply(use.Rule, answer.Received, now)
		// The rest of someone who signed out can go right away.
		if answer.Received != "" && body.AppUseUser != body.ConsoleUser {
			s.checkInSoon()
		}
	}
	if use := s.logs[body.ConsoleUser]; use != nil && body.ConsoleUser != "" {
		use.ClockOffset, use.Limits = offset, core.NewIdleLimits(answer.Idle, answer.Watching)
		use.Apply(core.AppUseRule{Record: answer.Record, Hours: answer.Hours}, answer.Received, now)
	}
	s.tellAgent()
	again := s.askAgain
	first := s.control.Rev == ""
	s.saveAppUse()
	s.mu.Unlock()
	if first {
		// The server knows who is signed in now.
		again()
	}
	s.sendReports(ctx)
}

// keepAsking keeps one request open on the server, so that a teacher's lock, app
// block or look at the screen reaches this PC within a second or two.
func (s *Service) keepAsking(ctx context.Context) {
	failures := 0
	for ctx.Err() == nil {
		s.mu.Lock()
		rev, session := s.control.Rev, s.session
		asking, cancel := context.WithCancel(ctx)
		s.askAgain = cancel
		s.mu.Unlock()

		pause := 2 * time.Second
		if session != nil {
			var answer core.LiveAnswer
			// With who it is about, so that a lock or a picture never goes to or
			// comes from the next person at a shared PC.
			body := map[string]any{"serial_number": s.serial, "console_user": session.User, "rev": rev}
			err := s.server.post(asking, "live", 40*time.Second, body, &answer)
			switch {
			case err == nil:
				failures, pause = 0, 200*time.Millisecond
				s.fromServer(session, answer)
			case asking.Err() != nil, err == statusError(412):
				// 412: the server hasn't heard yet who is signed in now.
				pause = time.Second
				if asking.Err() != nil {
					pause = 100 * time.Millisecond
				}
			default:
				// What is on stays on until its own time runs out. Losing Wi-Fi must not
				// end a lock, or keep one forever.
				failures++
				pause = min(30*time.Second, time.Duration(failures)*3*time.Second) + rand.N(2*time.Second)
				if failures%10 == 1 {
					log.Printf("live: %v", err)
				}
			}
		}
		select {
		case <-asking.Done():
		case <-time.After(pause):
		}
		cancel()
	}
}

func (s *Service) fromServer(session *Session, answer core.LiveAnswer) {
	s.mu.Lock()
	defer s.mu.Unlock()
	// Someone else signed in meanwhile.
	if s.session != session {
		return
	}
	if answer.Rev != s.control.Rev {
		s.control.Apply(answer, time.Now())
		s.tellAgent()
	}
	if s.agent != nil && (answer.SendScreen != "" || answer.SendApps || answer.Notice != "") {
		_ = s.agent.Send(link.ToAgent{Screen: answer.SendScreen, Apps: answer.SendApps, Notice: answer.Notice})
	}
}
