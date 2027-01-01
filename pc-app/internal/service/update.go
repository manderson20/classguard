package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/manderson20/classguard/pc-app/internal"
	"github.com/manderson20/classguard/pc-app/internal/core"
)

// How long a new version has to run before the old one is thrown away.
const settled = 30 * time.Second

func fingerprint(v any) string {
	data, _ := json.Marshal(v)
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func Platform() string { return runtime.GOOS + "-" + runtime.GOARCH }

func program() (path, backup string, err error) {
	path, err = os.Executable()
	return path, path + ".old", err
}

func (s *Service) saveUpdate() {
	if err := save(s.path("update.json"), s.update); err != nil {
		log.Printf("update: %v", err)
	}
}

// startedAfterUpdate counts how often a new version starts, and brings the old
// one back when it keeps stopping.
func (s *Service) startedAfterUpdate() error {
	path, backup, err := program()
	if err != nil {
		return err
	}
	if s.update.Trying == "" {
		_ = os.Remove(backup)
		_ = os.Remove(path + ".bad")
		return nil
	}
	version := s.update.Trying
	if s.update.Starts++; s.update.Starts > core.MaxStarts && version == internal.Version {
		s.update.Fail(version, fmt.Sprintf("Version %s did not keep running. The earlier version is back in place.", version), time.Now())
		s.saveUpdate()
		if err := swap(path, backup, path+".bad"); err != nil {
			return err
		}
		return ErrRestart
	}
	s.saveUpdate()
	time.AfterFunc(settled, func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if version == internal.Version {
			s.update.Error, s.update.FailedVersion = "", ""
		}
		s.update.Trying, s.update.Starts = "", 0
		s.saveUpdate()
		_ = os.Remove(backup)
		_ = os.Remove(path + ".bad")
	})
	return nil
}

// swap puts a new file in place of the program, which may be running, and keeps
// the old one.
func swap(path, with, keep string) error {
	_ = os.Remove(keep)
	if err := os.Rename(path, keep); err != nil {
		return err
	}
	if err := os.Rename(with, path); err != nil {
		if back := os.Rename(keep, path); back != nil {
			log.Printf("update: %v", back)
		}
		return err
	}
	return nil
}

// updateIfDue installs what the server offers, at most once an hour or when an
// administrator asks for it. Only ClassGuard restarts, never the PC.
func (s *Service) updateIfDue(ctx context.Context) error {
	// A copy without a key can't tell a good update from a bad one.
	if internal.ReleaseKey == "" {
		return nil
	}
	query := url.Values{"serial": {s.serial}, "platform": {Platform()}}
	data, err := s.server.get(ctx, "update", query, 15*time.Second)
	var offer core.Offer
	// Offline is normal for a laptop, so it isn't reported.
	if err != nil || json.Unmarshal(data, &offer) != nil {
		return nil
	}
	s.mu.Lock()
	before := s.update
	wanted := s.update.Trying == "" && s.update.Wants(internal.Version, offer, time.Now())
	if s.update != before {
		s.saveUpdate()
	}
	s.mu.Unlock()
	if !wanted {
		return nil
	}
	err = s.install(ctx, offer)
	s.mu.Lock()
	defer s.mu.Unlock()
	defer s.saveUpdate()
	if err != nil {
		log.Printf("update: %v", err)
		s.update.Fail(offer.Version, fmt.Sprintf("Version %s was not installed: %v.", offer.Version, err), time.Now())
		s.checkInSoon()
		return nil
	}
	s.update.Trying, s.update.Starts = offer.Version, 0
	return ErrRestart
}

func (s *Service) install(ctx context.Context, offer core.Offer) error {
	file, err := s.server.get(ctx, "download/"+Platform(), nil, 10*time.Minute)
	if err != nil {
		return err
	}
	if err := core.CheckDownload(file, offer, Platform(), internal.ReleaseKey); err != nil {
		return err
	}
	path, backup, err := program()
	if err != nil {
		return err
	}
	fresh := filepath.Join(filepath.Dir(path), "new-"+filepath.Base(path))
	defer os.Remove(fresh)
	if err := os.WriteFile(fresh, file, 0o755); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	said, err := exec.CommandContext(ctx, fresh, "version").Output()
	if err != nil {
		return fmt.Errorf("it doesn't start on this PC")
	}
	if strings.TrimSpace(string(said)) != offer.Version {
		return fmt.Errorf("it is another version than the server said")
	}
	return swap(path, fresh, backup)
}
