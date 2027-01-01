package core

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"testing"
	"time"
)

var (
	word      = App{ID: "winword.exe", Name: "Microsoft Word"}
	chromeApp = App{ID: "chrome.exe", Name: "Google Chrome"}
	start     = time.Date(2027, 1, 4, 10, 0, 0, 0, time.Local) // a Monday
)

func recording() *AppUseLog {
	l := NewAppUseLog("student")
	l.Rule = AppUseRule{Record: true}
	return l
}

// use has an app in front for a while, looked at every 5 seconds.
func use(l *AppUseLog, at time.Time, app App, d time.Duration, others ...App) time.Time {
	for end := at.Add(d); at.Before(end); {
		at = at.Add(LookEvery)
		l.Look(at, app, others, LookEvery)
	}
	return at
}

func id(n string) func() string { return func() string { return n } }

func TestCountsFrontAndBackground(t *testing.T) {
	l := recording()
	at := use(l, start, word, 5*time.Minute, chromeApp, word)
	b := l.Next(at.Add(3*time.Minute), id("a"))
	if len(b.Entries) != 2 || b.Entries[0].Seconds != 300 || b.Entries[0].Background != 0 || b.Entries[1].Background != 300 || b.Entries[1].Seconds != 0 {
		t.Fatalf("%+v", b.Entries)
	}
	if len(b.Sessions) != 1 || b.Sessions[0].End-b.Sessions[0].Start != 300 || b.Sessions[0].ID != word.ID {
		t.Fatalf("%+v", b.Sessions)
	}
	if len(b.Active) != 1 || b.Active[0].ID != "" {
		t.Fatalf("%+v", b.Active)
	}
}

func TestBatchStaysTheSameUntilConfirmed(t *testing.T) {
	l := recording()
	at := use(l, start, word, time.Minute)
	first := *l.Next(at, id("a"))
	at = use(l, at, word, time.Minute)
	// Also after a restart.
	saved, _ := json.Marshal(l)
	l = &AppUseLog{}
	if err := json.Unmarshal(saved, l); err != nil {
		t.Fatal(err)
	}
	if again := l.Next(at, id("b")); again.Batch != "a" || again.Entries[0].Seconds != first.Entries[0].Seconds {
		t.Fatalf("%+v", again)
	}
	l.Apply(l.Rule, "a", at)
	if next := l.Next(at, id("c")); next.Batch != "c" || next.Entries[0].Seconds != 60 {
		t.Fatalf("%+v", next)
	}
}

func TestNotRecordedForgetsEverything(t *testing.T) {
	l := recording()
	at := use(l, start, word, time.Minute)
	l.Apply(AppUseRule{}, "", at)
	at = use(l, at, word, time.Minute)
	if l.Next(at.Add(time.Hour), id("a")) != nil {
		t.Fatal("kept something")
	}
}

func TestSchoolHours(t *testing.T) {
	hours := []SchoolDay{{Day: 1, Start: "08:00", End: "15:00"}}
	r := AppUseRule{Record: true, Hours: &hours}
	for at, want := range map[time.Time]bool{
		start: true, start.Add(5 * time.Hour): false, start.Add(-2*time.Hour - time.Second): false, start.Add(24 * time.Hour): false,
	} {
		if r.Allows(at) != want {
			t.Errorf("%v: %v", at, !want)
		}
	}
	if (AppUseRule{Record: true, Hours: &[]SchoolDay{}}).Allows(start) {
		t.Error("recorded without a bell schedule")
	}
}

func TestSleepAndOldDays(t *testing.T) {
	l := recording()
	l.Look(start, word, nil, time.Hour)
	if l.Next(start, id("a")) != nil {
		t.Fatal("counted time asleep")
	}
	use(l, start, word, time.Minute)
	if l.Next(start.AddDate(0, 0, 40), id("a")) != nil {
		t.Fatal("kept what the server refuses")
	}
}

func TestLongSessionIsSentInParts(t *testing.T) {
	l := recording()
	at := use(l, start, word, 25*time.Minute)
	b := l.Next(at, id("a"))
	if len(b.Sessions) != 2 || b.Sessions[1].Start != b.Sessions[0].End {
		t.Fatalf("%+v", b.Sessions)
	}
}

func TestIdle(t *testing.T) {
	five := 300.0
	l := NewIdleLimits(&five, nil)
	if !l.InUse(4*time.Minute, false) || l.InUse(5*time.Minute, false) || !l.InUse(time.Hour, true) || l.InUse(3*time.Hour, true) {
		t.Fatal(l)
	}
}

func TestWrongClock(t *testing.T) {
	server := float64(start.Unix())
	if ClockOffset(&server, start.Add(time.Minute)) != 0 || ClockOffset(&server, start.Add(-time.Hour)) != time.Hour || ClockOffset(nil, start) != 0 {
		t.Fatal("offset")
	}
}

func TestStaffCodes(t *testing.T) {
	// The same values as in backend/test/macAppUse.test.js and StaffCodeTests.swift
	// would give; here both sides of the same steps are compared.
	hash := hashCode("abc-123-xyz", "salt", 1000)
	c := &StaffCodes{Salt: "salt", Rounds: 1000, Lock: []string{fingerprint(hash, "pc1")}}
	if c.Match("ABC l23 XYZ", "PC1") != hash {
		t.Error("mistyped letters and capitals")
	}
	if c.Match("abc-123-xyz", "PC2") != "" || c.Match("nope", "PC1") != "" || (*StaffCodes)(nil).Match("x", "PC1") != "" {
		t.Error("worked where it shouldn't")
	}
	if r := NewOverrideReport("PC1", "1", "", start); r.OK || r.Proof != "" {
		t.Error("wrong code has proof")
	}
}

func TestCodeTries(t *testing.T) {
	var c CodeTries
	for range 5 {
		if c.MustWait(start) {
			t.Fatal("too soon")
		}
		c.Add(false, start)
	}
	if !c.MustWait(start.Add(59*time.Second)) || c.MustWait(start.Add(time.Minute)) {
		t.Fatal("wait")
	}
}

func TestLockEndsByItselfAndByCode(t *testing.T) {
	var c Control
	c.Apply(LiveAnswer{Lock: &Lock{ID: "1", Seconds: 60}}, start)
	if c.Lock(start) == nil || c.Lock(start.Add(time.Minute)) != nil {
		t.Fatal("time")
	}
	c.EndLock("1")
	c.Apply(LiveAnswer{Lock: &Lock{ID: "1", Seconds: 60}}, start)
	if c.Lock(start) != nil {
		t.Fatal("came back after a code")
	}
	c.Apply(LiveAnswer{Lock: &Lock{ID: "2", Seconds: 60}}, start)
	if c.Lock(start) == nil {
		t.Fatal("a new lock must cover it again")
	}
}

func TestBlockList(t *testing.T) {
	var c Control
	c.Apply(LiveAnswer{Blocked: []BlockedApp{{App{ID: "WINWORD.EXE"}, 60}, {App{ID: "Explorer.exe"}, 60}}}, start)
	on := c.Blocked(start)
	if !IsBlocked(on, "renamed.exe", "WinWord.exe") || IsBlocked(on, "explorer.exe") || IsBlocked(on, "chrome.exe", "") || len(c.Blocked(start.Add(time.Hour))) != 0 {
		t.Fatal(on)
	}
}

func TestUpdates(t *testing.T) {
	public, private, _ := ed25519.GenerateKey(nil)
	key, file := base64.StdEncoding.EncodeToString(public), []byte("program")
	sum := sha256.Sum256(file)
	sign := func(version, platform string) Offer {
		return Offer{Version: version, Signature: base64.StdEncoding.EncodeToString(
			ed25519.Sign(private, SignedText(version, platform, hex.EncodeToString(sum[:]))))}
	}
	o := sign("0.2.0", "windows-amd64")
	if err := CheckDownload(file, o, "windows-amd64", key); err != nil {
		t.Error(err)
	}
	newer := o
	newer.Version = "0.3.0"
	for name, err := range map[string]error{
		"changed file": CheckDownload([]byte("other"), o, "windows-amd64", key), "other platform": CheckDownload(file, o, "linux-amd64", key),
		"other version": CheckDownload(file, newer, "windows-amd64", key), "no key": CheckDownload(file, o, "windows-amd64", ""),
	} {
		if err == nil {
			t.Error(name)
		}
	}

	s := &UpdateState{}
	if !s.Wants("0.1.0", o, start) {
		t.Error("newer")
	}
	s.Fail("0.2.0", "broken", start)
	if s.Wants("0.1.0", o, start.Add(2*time.Hour)) || !s.Wants("0.1.0", o, start.Add(25*time.Hour)) {
		t.Error("leave a failed version alone for a day")
	}
	o.Request = "now"
	if !s.Wants("0.1.0", o, start.Add(25*time.Hour+time.Minute)) || s.Wants("0.1.0", o, start.Add(25*time.Hour+2*time.Minute)) {
		t.Error("update now")
	}
	if s.Wants("0.10.0", Offer{Version: "0.9.0", Request: "x"}, start) || !Newer("0.10.0", "0.9.9") || Newer("1.0", "1.0.0") {
		t.Error("never goes back")
	}
}
