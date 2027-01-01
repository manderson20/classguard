package core

import (
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"slices"
	"strings"
	"time"
)

// StaffCodes are the override codes that work on this PC, from the server. They
// are only fingerprints, and are kept in memory only, so after a restart this PC
// needs its server once. See backend/src/services/staffCodes.js.
type StaffCodes struct {
	Salt   string   `json:"salt"`
	Rounds int      `json:"rounds"`
	Lock   []string `json:"lock"`
}

// Match returns proof of the code that was typed, or "" when it doesn't work here.
func (c *StaffCodes) Match(code, serial string) string {
	if c == nil || c.Rounds < 1 || c.Rounds > 10_000_000 {
		return ""
	}
	hash := hashCode(code, c.Salt, c.Rounds)
	if slices.Contains(c.Lock, fingerprint(hash, serial)) {
		return hash
	}
	return ""
}

// Capitals and dashes don't matter, nor do letters that look like numbers.
func normalizeCode(code string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(code) {
		switch {
		case r == 'o':
			b.WriteByte('0')
		case r == 'i' || r == 'l':
			b.WriteByte('1')
		case r >= 'a' && r <= 'z' || r >= '0' && r <= '9':
			b.WriteRune(r)
		}
	}
	return b.String()
}

// Slow on purpose, so that codes can't be guessed from a fingerprint.
func hashCode(code, salt string, rounds int) string {
	key, err := pbkdf2.Key(sha256.New, normalizeCode(code), []byte(salt), rounds, 32)
	if err != nil {
		return ""
	}
	return hex.EncodeToString(key)
}

func fingerprint(hash, serial string) string {
	sum := sha256.Sum256([]byte(hash + ":" + strings.ToUpper(serial)))
	return hex.EncodeToString(sum[:])
}

// OverrideReport tells the server that someone typed an override code here,
// right or wrong.
type OverrideReport struct {
	Serial string `json:"serial_number"`
	// The same each time this is sent, so the server counts it once.
	ID     string `json:"id"`
	Screen string `json:"screen"`
	// The lock that the code ended, so the server never ends a newer one.
	LockID string `json:"lock_id"`
	UsedAt int64  `json:"used_at"`
	OK     bool   `json:"ok"`
	// Shows whose code it was, without the code.
	Proof string `json:"proof,omitempty"`
	// Who was signed in. The server may only hear of this after the next person is.
	User  string `json:"console_user"`
	Email string `json:"email"`
}

// NewOverrideReport takes the hash from Match, which is empty for a wrong code.
func NewOverrideReport(serial, lockID, hash string, now time.Time) OverrideReport {
	r := OverrideReport{Serial: serial, ID: NewID(), Screen: "lock", LockID: lockID, UsedAt: now.Unix(), OK: hash != ""}
	if r.OK {
		mac := hmac.New(sha256.New, []byte(hash))
		fmt.Fprintf(mac, "%s|%s|%s|%d", r.ID, strings.ToUpper(serial), r.Screen, r.UsedAt)
		r.Proof = hex.EncodeToString(mac.Sum(nil))
	}
	return r
}

// NewID makes a random UUID.
func NewID() string {
	var b [16]byte
	rand.Read(b[:])
	b[6], b[8] = b[6]&0x0f|0x40, b[8]&0x3f|0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}

// CodeTries makes someone who keeps guessing wait.
type CodeTries struct {
	wrong        int
	blockedUntil time.Time
}

func (t *CodeTries) MustWait(now time.Time) bool { return now.Before(t.blockedUntil) }

func (t *CodeTries) Add(correct bool, now time.Time) {
	if t.wrong++; correct {
		t.wrong = 0
	}
	if t.wrong >= 5 {
		t.wrong, t.blockedUntil = 0, now.Add(time.Minute)
	}
}
