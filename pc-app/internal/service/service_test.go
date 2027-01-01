package service

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/manderson20/classguard/pc-app/internal/link"
)

func TestSerial(t *testing.T) {
	for given, want := range map[string]string{
		"5CD1234ABC": "5CD1234ABC", " abc 123/x ": "ABC-123-X", "To be filled by O.E.M.": "PC-", "Default string": "PC-", "0000000": "PC-", "": "PC-",
	} {
		got := Serial(given, "4c4c4544-0031-3510-8052-b4c04f4e3732", "")
		if got != want && !(want == "PC-" && strings.HasPrefix(got, "PC-") && len(got) > 10) {
			t.Errorf("%q: %q", given, got)
		}
	}
	if Serial("", "4c4c4544-0031-3510-8052-b4c04f4e3732", "a") == Serial("", "4c4c4544-0031-3510-8052-b4c04f4e3733", "a") {
		t.Error("two PCs without a serial number got the same name")
	}
}

func TestConfig(t *testing.T) {
	key := strings.Repeat("a", 64)
	for address, ok := range map[string]bool{
		"https://classguard.example.org": true, "https://classguard.example.org/fleet": true, "http://127.0.0.1:8080": true,
		"http://classguard.example.org": false, "https://user@example.org": false, "": false, "file:///etc/passwd": false,
	} {
		c := Config{ServerURL: address, EnrollmentKey: key}
		if err := c.Check(); (err == nil) != ok {
			t.Errorf("%q: %v", address, err)
		}
	}
	if (&Config{ServerURL: "https://example.org"}).Check() == nil {
		t.Error("a missing key passed")
	}
}

// fakePC is a PC that the test signs people in to.
type fakePC struct {
	mu      sync.Mutex
	session *Session
	changed chan struct{}
	states  chan link.State
}

func (p *fakePC) Serial() string           { return "PC1" }
func (p *fakePC) Name() string             { return "lab-1" }
func (p *fakePC) System() (string, string) { return "linux", "Test" }
func (p *fakePC) Uptime() time.Duration    { return time.Hour }
func (p *fakePC) Changed() <-chan struct{} { return p.changed }
func (p *fakePC) Session() *Session        { p.mu.Lock(); defer p.mu.Unlock(); return p.session }
func (p *fakePC) signIn(s *Session) {
	p.mu.Lock()
	p.session = s
	p.mu.Unlock()
	p.changed <- struct{}{}
}

type pipes struct {
	io.Reader
	io.Writer
	close func()
}

func (p pipes) Close() error { p.close(); return nil }

func (p *fakePC) StartAgent(*Session) (io.ReadWriteCloser, error) {
	in, out := io.Pipe()
	quiet, end := io.Pipe()
	go func() {
		_ = link.Read(in, func(m link.ToAgent) {
			if m.State != nil {
				p.states <- *m.State
			}
		})
	}()
	return pipes{quiet, out, func() { out.Close(); end.Close() }}, nil
}

// A lock for one student must never reach the next person at the same PC, and
// never an administrator.
func TestLockStaysWithItsStudent(t *testing.T) {
	var mu sync.Mutex
	known := ""
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		defer mu.Unlock()
		user, _ := body["console_user"].(string)
		switch {
		case strings.HasSuffix(r.URL.Path, "/check-in"):
			known = user
			_, _ = w.Write([]byte(`{}`))
		case strings.HasSuffix(r.URL.Path, "/live"):
			if user != known {
				w.WriteHeader(412)
				return
			}
			answer := `{"rev":"free","blocked_apps":[]}`
			if user != "other" {
				answer = `{"rev":"locked","blocked_apps":[],"lock":{"id":"1","by":"Terry Teacher","seconds":600}}`
			}
			_, _ = w.Write([]byte(answer))
		}
	}))
	defer server.Close()
	folder := t.TempDir()
	if err := SaveConfig(folder, Config{ServerURL: server.URL, EnrollmentKey: strings.Repeat("a", 64)}); err != nil {
		t.Fatal(err)
	}
	pc := &fakePC{changed: make(chan struct{}, 1), states: make(chan link.State, 100)}
	s, err := New(pc, folder)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error)
	go func() { done <- s.Run(ctx) }()

	locked := func(wait time.Duration) bool {
		timeout := time.After(wait)
		for {
			select {
			case state := <-pc.states:
				if state.Lock != nil {
					return true
				}
			case <-timeout:
				return false
			}
		}
	}
	pc.signIn(&Session{ID: "1", User: "student"})
	if !locked(10 * time.Second) {
		t.Fatal("the student was not locked")
	}
	pc.signIn(nil)
	time.Sleep(200 * time.Millisecond)
	for len(pc.states) > 0 {
		<-pc.states
	}
	pc.signIn(&Session{ID: "2", User: "other"})
	if locked(3 * time.Second) {
		t.Error("the next student got the lock")
	}
	pc.signIn(&Session{ID: "3", User: "admin", Administrator: true})
	if locked(3 * time.Second) {
		t.Error("an administrator was locked")
	}
	cancel()
	if err := <-done; err != nil {
		t.Error(err)
	}
}
