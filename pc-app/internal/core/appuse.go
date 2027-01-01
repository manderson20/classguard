// Package core holds the rules of the ClassGuard app that don't touch the
// computer, so they are the same on Windows and Linux and can be tested anywhere.
// They match the Mac app (mac-app/Sources/ClassGuardCore).
package core

import (
	"math"
	"time"
)

const (
	// LookEvery is how often the app in front is looked at.
	LookEvery = 5 * time.Second
	// The server takes this many entries at a time, and refuses anything older.
	batchSize = 200
	keepDays  = 31
	// Longer without use than this ends a session. The server uses the same.
	longestGap = 60
	// A long session is sent in parts, so that the server isn't far behind. It
	// joins them again.
	longestPart = 600
)

// SchoolDay holds the school hours on one weekday (0 is Sunday), such as "08:00".
type SchoolDay struct {
	Day   int    `json:"day"`
	Start string `json:"start"`
	End   string `json:"end"`
}

// AppUseRule says when the school wants app use recorded.
type AppUseRule struct {
	Record bool `json:"record"`
	// nil: all the time. Empty: never, because there is no bell schedule.
	Hours *[]SchoolDay `json:"hours"`
}

func (r AppUseRule) Allows(at time.Time) bool {
	if !r.Record || r.Hours == nil {
		return r.Record
	}
	now := at.Format("15:04")
	for _, h := range *r.Hours {
		if h.Day == int(at.Weekday()) && h.Start <= now && now < h.End {
			return true
		}
	}
	return false
}

// IdleLimits says how long without the keyboard or mouse still counts.
type IdleLimits struct {
	Usual time.Duration `json:"usual"`
	// While an app keeps the display on, such as a video or a presentation. Not
	// without end, so that a PC nobody is at doesn't count all night.
	Watching time.Duration `json:"watching"`
}

func NewIdleLimits(usual, watching *float64) IdleLimits {
	limit := func(v *float64, other time.Duration) time.Duration {
		if v == nil {
			return other
		}
		return time.Duration(min(max(*v, 60), 12*3600) * float64(time.Second))
	}
	u := limit(usual, 10*time.Minute)
	return IdleLimits{Usual: u, Watching: max(u, limit(watching, 2*time.Hour))}
}

func (l IdleLimits) InUse(idle time.Duration, displayKeptOn bool) bool {
	if displayKeptOn {
		return idle < l.Watching
	}
	return idle < l.Usual
}

// App is one app, by the name of its program file.
type App struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type AppUseEntry struct {
	Day        string `json:"day"`
	ID         string `json:"id"`
	Name       string `json:"name"`
	Seconds    int    `json:"seconds"`
	Background int    `json:"background_seconds"`
}

// AppSession is an app that was in front from one time to another, in seconds since 1970.
type AppSession struct {
	Day   string `json:"day"`
	ID    string `json:"id"`
	Start int64  `json:"start"`
	End   int64  `json:"end"`
}

type AppUseBatch struct {
	Batch    string        `json:"batch"`
	Entries  []AppUseEntry `json:"entries"`
	Sessions []AppSession  `json:"sessions"`
	// When someone was using this PC, whatever the app. Their ID is empty.
	Active []AppSession `json:"active"`
}

func day(t time.Time) string { return t.Format("2006-01-02") }

// ClockOffset is how far this PC's clock is off. Small differences are left
// alone, because the answer itself takes a moment to arrive.
func ClockOffset(server *float64, now time.Time) time.Duration {
	if server == nil {
		return 0
	}
	offset := time.Duration((*server - float64(now.UnixMilli())/1000) * float64(time.Second))
	if offset.Abs() < 2*time.Minute {
		return 0
	}
	return offset
}

// timeline keeps when each app was in front, to the minute: for every minute, the
// app that was in front longest. Someone who switches back and forth all day
// would fill the server otherwise. Totals count every second.
type timeline struct {
	Minute   int64        `json:"minute"`
	Apps     []AppSession `json:"apps"`
	Seconds  []float64    `json:"seconds"`
	Current  *AppSession  `json:"current"`
	Finished []AppSession `json:"finished"`
}

func (t *timeline) add(at time.Time, id string, used float64) {
	end, d := at.Unix(), day(at)
	// Ending on the minute belongs to the one before.
	t.closeMinute((end - 1) / 60)
	for i := range t.Apps {
		if t.Apps[i].ID == id && t.Apps[i].Day == d {
			t.Apps[i].End = end
			t.Seconds[i] += used
			return
		}
	}
	t.Apps = append(t.Apps, AppSession{Day: d, ID: id, Start: end - int64(used), End: end})
	t.Seconds = append(t.Seconds, used)
}

// settle ends what is over by now.
func (t *timeline) settle(now time.Time) {
	t.closeMinute(now.Unix() / 60)
	if c := t.Current; c != nil && math.Abs(float64(now.Unix()-c.End)) > longestGap+60 {
		t.finish()
	}
}

func (t *timeline) take(n int) []AppSession {
	n = min(n, len(t.Finished))
	taken := append([]AppSession{}, t.Finished[:n]...)
	t.Finished = append([]AppSession{}, t.Finished[n:]...)
	return taken
}

func (t *timeline) closeMinute(now int64) {
	if now == t.Minute {
		return
	}
	t.Minute = now
	apps, seconds := t.Apps, t.Seconds
	t.Apps, t.Seconds = nil, nil
	if len(apps) == 0 {
		return
	}
	most := 0
	for i := range seconds {
		if seconds[i] > seconds[most] {
			most = i
		}
	}
	next := apps[most]
	if c := t.Current; c != nil && c.ID == next.ID && c.Day == next.Day && next.Start >= c.Start && next.Start-c.End <= longestGap {
		c.End = max(c.End, next.End)
	} else {
		t.finish()
		t.Current = &next
	}
	if t.Current.End-t.Current.Start >= longestPart {
		t.finish()
	}
}

func (t *timeline) finish() {
	if c := t.Current; c != nil && c.End > c.Start {
		t.Finished = append(t.Finished, *c)
	}
	t.Current = nil
}

func (t *timeline) dropBefore(d string) {
	kept := []AppSession{}
	for _, s := range t.Finished {
		if s.Day >= d {
			kept = append(kept, s)
		}
	}
	t.Finished = kept
}

type total struct {
	Day        string  `json:"day"`
	ID         string  `json:"id"`
	Name       string  `json:"name"`
	Seconds    float64 `json:"seconds"`
	Background float64 `json:"background"`
}

// AppUseLog is the app use the server doesn't have yet.
//
// What is being sent keeps its number and content until the server confirms it,
// so a reply that gets lost can't count the same time twice.
type AppUseLog struct {
	// Kept so that a PC that restarts offline goes on as it was told.
	Rule   AppUseRule `json:"rule"`
	Limits IdleLimits `json:"limits"`
	// Who it belongs to. On a shared PC it must not reach the next person.
	User        string        `json:"user"`
	Email       string        `json:"email"`
	ClockOffset time.Duration `json:"clock_offset"`

	Totals   []total      `json:"totals"`
	Sending  *AppUseBatch `json:"sending"`
	Timeline timeline     `json:"timeline"`
	Active   timeline     `json:"active"`
}

func NewAppUseLog(user string) *AppUseLog {
	return &AppUseLog{User: user, Limits: NewIdleLimits(nil, nil)}
}

// Time is the time, also when this PC's own clock is wrong.
func (l *AppUseLog) Time(now time.Time) time.Time { return now.Add(l.ClockOffset) }

// Look counts what was on the screen for this long, until now.
func (l *AppUseLog) Look(now time.Time, front App, others []App, elapsed time.Duration) {
	// A long gap means that the PC slept or this app was held up, and nobody
	// knows what was in front.
	if elapsed <= 0 || elapsed > 3*LookEvery || front.ID == "" {
		return
	}
	at, seconds := l.Time(now), elapsed.Seconds()
	if !l.Rule.Allows(at) {
		return
	}
	l.count(at, front).Seconds += seconds
	l.Timeline.add(at, front.ID, seconds)
	l.Active.add(at, "", seconds)
	counted := map[string]bool{front.ID: true}
	for _, app := range others {
		if app.ID != "" && !counted[app.ID] {
			counted[app.ID] = true
			l.count(at, app).Background += seconds
		}
	}
}

func (l *AppUseLog) count(at time.Time, app App) *total {
	d := day(at)
	for i := range l.Totals {
		if l.Totals[i].Day == d && l.Totals[i].ID == app.ID {
			l.Totals[i].Name = app.Name
			return &l.Totals[i]
		}
	}
	l.Totals = append(l.Totals, total{Day: d, ID: app.ID, Name: app.Name})
	return &l.Totals[len(l.Totals)-1]
}

// Next is what to send now: the batch that wasn't confirmed, or else a new one.
func (l *AppUseLog) Next(now time.Time, newID func() string) *AppUseBatch {
	at := l.Time(now)
	oldest := day(at.AddDate(0, 0, -keepDays))
	l.Timeline.settle(at)
	l.Active.settle(at)
	l.Timeline.dropBefore(oldest)
	l.Active.dropBefore(oldest)
	kept := []total{}
	for _, t := range l.Totals {
		if t.Day >= oldest {
			kept = append(kept, t)
		}
	}
	l.Totals = kept
	if l.Sending != nil {
		return l.Sending
	}
	entries := []AppUseEntry{}
	for i := range l.Totals {
		if len(entries) == batchSize {
			break
		}
		t := &l.Totals[i]
		s, b := int(t.Seconds), int(t.Background)
		if s == 0 && b == 0 {
			continue
		}
		entries = append(entries, AppUseEntry{Day: t.Day, ID: t.ID, Name: t.Name, Seconds: s, Background: b})
		t.Seconds -= float64(s)
		t.Background -= float64(b)
	}
	sessions, active := l.Timeline.take(batchSize), l.Active.take(batchSize)
	if len(entries) == 0 && len(sessions) == 0 && len(active) == 0 {
		return nil
	}
	l.Sending = &AppUseBatch{Batch: newID(), Entries: entries, Sessions: sessions, Active: active}
	return l.Sending
}

// Apply takes the server's answer to a check-in.
func (l *AppUseLog) Apply(rule AppUseRule, received string, now time.Time) {
	l.Rule = rule
	if !rule.Record {
		l.Totals, l.Sending, l.Timeline, l.Active = nil, nil, timeline{}, timeline{}
		return
	}
	if l.Sending != nil && l.Sending.Batch == received {
		l.Sending = nil
	}
	today := day(l.Time(now))
	kept := []total{}
	for _, t := range l.Totals {
		// Fractions of a second left over from earlier days.
		if t.Day == today || t.Seconds >= 1 || t.Background >= 1 {
			kept = append(kept, t)
		}
	}
	l.Totals = kept
}
