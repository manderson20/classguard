package core

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// Offer is what the server wants this PC to run. Version is empty when updates
// are switched off.
type Offer struct {
	Version string `json:"version"`
	// Different each time an administrator of ClassGuard presses "Update now" for
	// this PC.
	Request   string `json:"request"`
	SHA256    string `json:"sha256"`
	Signature string `json:"signature"`
}

// UpdateState is how the last update went. Kept in a file, because an update
// restarts the service.
type UpdateState struct {
	CheckedAt     time.Time `json:"checked_at"`
	Request       string    `json:"request"`
	FailedVersion string    `json:"failed_version"`
	FailedAt      time.Time `json:"failed_at"`
	Error         string    `json:"error"`
	// Set while a new version still has to show that it works, with how often it
	// was started.
	Trying string `json:"trying"`
	Starts int    `json:"starts"`
}

const (
	updateEvery = time.Hour
	// A version that can't work here would otherwise restart ClassGuard every hour.
	retryAfter = 24 * time.Hour
	// MaxStarts is how often a new version may start before the old one comes back.
	MaxStarts = 3
)

func (s *UpdateState) Fail(version, reason string, now time.Time) {
	s.FailedVersion, s.FailedAt, s.Error, s.Trying, s.Starts = version, now, reason, "", 0
}

// Wants says whether to install what the server offers, now.
func (s *UpdateState) Wants(installed string, o Offer, now time.Time) bool {
	asked := o.Request != "" && o.Request != s.Request
	if !asked && now.After(s.CheckedAt) && now.Sub(s.CheckedAt) < updateEvery {
		return false
	}
	s.CheckedAt, s.Request = now, o.Request
	// Never goes back to an older version.
	if o.Version == "" || !Newer(o.Version, installed) {
		if s.Error != "" && o.Version == installed {
			s.FailedVersion, s.Error = "", ""
		}
		return false
	}
	return asked || s.FailedVersion != o.Version || now.Before(s.FailedAt) || now.Sub(s.FailedAt) >= retryAfter
}

// Newer compares versions such as "0.10.0" and "0.9.1".
func Newer(a, b string) bool {
	x, y := strings.Split(a, "."), strings.Split(b, ".")
	for i := range max(len(x), len(y)) {
		var n, m int
		if i < len(x) {
			n, _ = strconv.Atoi(x[i])
		}
		if i < len(y) {
			m, _ = strconv.Atoi(y[i])
		}
		if n != m {
			return n > m
		}
	}
	return false
}

// SignedText is what the signature of a release covers: the version and the
// platform too, so that an old or a wrong file can't pass for a new one.
func SignedText(version, platform, sha256 string) []byte {
	return fmt.Appendf(nil, "classguard-pc-app|%s|%s|%s", version, platform, strings.ToLower(sha256))
}

// CheckDownload makes sure that the file was signed by whoever made this copy.
// The server can't change who that is.
func CheckDownload(file []byte, o Offer, platform, releaseKey string) error {
	key, err := base64.StdEncoding.DecodeString(releaseKey)
	if err != nil || len(key) != ed25519.PublicKeySize {
		return fmt.Errorf("this copy of ClassGuard can't check updates, because it was built without a release key")
	}
	sum := sha256.Sum256(file)
	signature, err := base64.StdEncoding.DecodeString(o.Signature)
	if err != nil || !ed25519.Verify(key, SignedText(o.Version, platform, hex.EncodeToString(sum[:])), signature) {
		return fmt.Errorf("the update was not signed by the maker of this copy")
	}
	return nil
}
