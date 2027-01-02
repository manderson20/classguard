package core

import (
	"strings"
	"time"
)

// Lock is a teacher's lock on this PC.
type Lock struct {
	// A new one each time a teacher locks this PC.
	ID      string `json:"id"`
	By      string `json:"by"`
	Message string `json:"message"`
	// How long it lasts unless the server says otherwise. A length of time,
	// because this PC's clock can be wrong.
	Seconds float64 `json:"seconds"`
}

type BlockedApp struct {
	App
	Seconds float64 `json:"seconds"`
}

// Test is a lockdown test in Chrome. Every other app closes while it goes on.
type Test struct {
	ID      string  `json:"id"`
	Seconds float64 `json:"seconds"`
	// Apps that the school lets stay open, such as a calculator.
	Allowed []string `json:"allowed_apps"`
}

// LiveAnswer is everything a teacher has turned on for this PC, and what the
// server wants back right now.
type LiveAnswer struct {
	Rev     string       `json:"rev"`
	Lock    *Lock        `json:"lock"`
	Blocked []BlockedApp `json:"blocked_apps"`
	// Close every browser except Google Chrome.
	ChromeOnly bool   `json:"chrome_only"`
	Test       *Test  `json:"test"`
	SendScreen string `json:"send_screen"` // "full", "thumb" or ""
	SendApps   bool   `json:"send_apps"`
	Notice     string `json:"notice"`
}

// Control is what is on right now. Everything in it ends by itself, also when
// this PC loses its connection.
type Control struct {
	Rev        string
	ChromeOnly bool

	lock      *Lock
	lockUntil time.Time
	blocked   map[string]time.Time
	test      *Test
	testUntil time.Time
	// The lock that a code ended.
	ended string
}

// Apply takes the server's answer. It always sends the whole list.
func (c *Control) Apply(a LiveAnswer, now time.Time) {
	c.Rev, c.ChromeOnly, c.lock, c.blocked = a.Rev, a.ChromeOnly, nil, map[string]time.Time{}
	if a.Lock != nil {
		c.lock, c.lockUntil = a.Lock, now.Add(seconds(a.Lock.Seconds))
	}
	c.test = a.Test
	if a.Test != nil {
		c.testUntil = now.Add(seconds(a.Test.Seconds))
	}
	for _, app := range a.Blocked {
		if id := strings.ToLower(app.ID); CanBlock(id) {
			c.blocked[id] = now.Add(seconds(app.Seconds))
		}
	}
}

func seconds(s float64) time.Duration { return time.Duration(s * float64(time.Second)) }

// Lock is the lock to show, or nil. A code ends one lock, so the next one covers
// this PC again, however soon it comes.
func (c *Control) Lock(now time.Time) *Lock {
	if c.lock == nil || c.lock.ID == c.ended || !now.Before(c.lockUntil) {
		return nil
	}
	return c.lock
}

// Test is the test that goes on, or nil.
func (c *Control) Test(now time.Time) *Test {
	if c.test == nil || !now.Before(c.testUntil) {
		return nil
	}
	return c.test
}

func (c *Control) EndLock(id string) { c.ended = id }

// Blocked lists the apps that are blocked now, in lower case.
func (c *Control) Blocked(now time.Time) []string {
	ids := []string{}
	for id, until := range c.blocked {
		if now.Before(until) {
			ids = append(ids, id)
		}
	}
	return ids
}
