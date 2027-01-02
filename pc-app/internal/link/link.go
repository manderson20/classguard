// Package link is how the two halves of ClassGuard on a PC talk: the service,
// which runs all the time and talks to the server, and the agent, which the
// service starts on the screen of whoever is signed in. They send each other
// lines of JSON over the agent's standard input and output.
package link

import (
	"bufio"
	"encoding/json"
	"io"
	"sync"

	"github.com/manderson20/classguard/pc-app/internal/core"
)

// ToAgent holds one or more things for the agent to do.
type ToAgent struct {
	State  *State      `json:"state,omitempty"`
	Screen string      `json:"screen,omitempty"` // "full" or "thumb"
	Apps   bool        `json:"apps,omitempty"`
	Notice string      `json:"notice,omitempty"`
	Code   *CodeResult `json:"code,omitempty"`
}

// State is everything that should be on right now.
type State struct {
	Lock       *core.Lock `json:"lock"`
	Blocked    []string   `json:"blocked"`
	ChromeOnly bool       `json:"chrome_only"`
	Test       *Test      `json:"test"`
	// What the school can see, for whoever asks the icon.
	About string `json:"about"`
}

// Test is a lockdown test that goes on.
type Test struct {
	ID      string   `json:"id"`
	Allowed []string `json:"allowed"`
}

type CodeResult struct {
	OK bool `json:"ok"`
	// Too many wrong codes.
	Wait bool `json:"wait"`
}

// ToService is what the agent sends back.
type ToService struct {
	Look *Look       `json:"look,omitempty"`
	Code *Code       `json:"code,omitempty"`
	JPEG []byte      `json:"jpeg,omitempty"`
	Size string      `json:"size,omitempty"`
	Apps *[]core.App `json:"apps,omitempty"`
	// Why something doesn't work on this PC, for the list on the server.
	Problem *string `json:"problem,omitempty"`
}

// Code is an override code that was typed for this lock.
type Code struct {
	Code string `json:"code"`
	Lock string `json:"lock"`
}

// Look is what is on the screen, every few seconds.
type Look struct {
	Front  core.App   `json:"front"`
	Others []core.App `json:"others"`
	// Seconds since the keyboard or mouse was used.
	Idle float64 `json:"idle"`
	// An app keeps the display on, such as a video or a call.
	KeptOn bool `json:"kept_on"`
	// The display is off, or the PC is locked.
	Away bool `json:"away"`
}

// Writer sends messages, one at a time.
type Writer struct {
	mu sync.Mutex
	w  io.Writer
}

func NewWriter(w io.Writer) *Writer { return &Writer{w: w} }

func (w *Writer) Send(message any) error {
	line, err := json.Marshal(message)
	if err != nil {
		return err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	_, err = w.w.Write(append(line, '\n'))
	return err
}

// Read hands over every message until the other side is gone.
func Read[T any](r io.Reader, handle func(T)) error {
	lines := bufio.NewScanner(r)
	lines.Buffer(nil, 32<<20)
	for lines.Scan() {
		var message T
		if err := json.Unmarshal(lines.Bytes(), &message); err != nil {
			return err
		}
		handle(message)
	}
	return lines.Err()
}
