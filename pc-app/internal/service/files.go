package service

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// Config is what the installer got from the school's server.
type Config struct {
	ServerURL     string `json:"server_url"`
	EnrollmentKey string `json:"enrollment_key"`
}

// Check refuses an address that would send the key over the network in the open.
func (c *Config) Check() error {
	u, err := url.Parse(strings.TrimSpace(c.ServerURL))
	local := err == nil && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1")
	if err != nil || u.Host == "" || u.User != nil || u.Scheme != "https" && !(u.Scheme == "http" && local) {
		return fmt.Errorf("the server address has to start with https://")
	}
	if !regexp.MustCompile(`^[0-9A-Za-z]{16,128}$`).MatchString(c.EnrollmentKey) {
		return fmt.Errorf("the enrollment key is missing")
	}
	c.ServerURL = u.Scheme + "://" + u.Host
	return nil
}

func load(path string, into any) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, into)
}

// save never leaves half a file behind.
func save(path string, what any) error {
	data, err := json.Marshal(what)
	if err != nil {
		return err
	}
	if err := os.WriteFile(path+".tmp", data, 0o600); err != nil {
		return err
	}
	return os.Rename(path+".tmp", path)
}

func LoadConfig(folder string) (Config, error) {
	var c Config
	err := load(filepath.Join(folder, "config.json"), &c)
	if err == nil {
		err = c.Check()
	}
	return c, err
}

func SaveConfig(folder string, c Config) error { return save(filepath.Join(folder, "config.json"), c) }

// DeviceKey is this PC's own key, made once. It stops one PC from posing as
// another. Only administrators can read it.
func DeviceKey(folder string) (string, error) {
	path := filepath.Join(folder, "device-key")
	if key, err := os.ReadFile(path); err == nil && len(key) == 64 {
		return string(key), nil
	}
	var b [32]byte
	rand.Read(b[:])
	key := hex.EncodeToString(b[:])
	return key, os.WriteFile(path, []byte(key), 0o600)
}

var notSerial = regexp.MustCompile(`[^A-Z0-9-]+`)

// What PC makers leave in place of a serial number.
var placeholders = regexp.MustCompile(`^(0+|1234567(89?0?)?|X+|N-?A|NONE|UNKNOWN|INVALID|EMPTY|DEFAULT.*|OEM|O-E-M-?|SERIAL.*|SYSTEM-SERIAL.*|TO-BE-FILLED.*|NOT-(SPECIFIED|APPLICABLE|AVAILABLE).*|CHASSIS-SERIAL.*|BSS-.*)$`)

// Serial picks the name this PC goes by: its serial number, or else an ID that
// no other PC has.
func Serial(serial, uuid, machineID string) string {
	tidy := func(s string) string { return strings.Trim(notSerial.ReplaceAllString(strings.ToUpper(s), "-"), "-") }
	if s := tidy(serial); len(s) >= 4 && len(s) <= 40 && !placeholders.MatchString(s) {
		return s
	}
	id := strings.ReplaceAll(tidy(uuid), "-", "")
	if len(id) != 32 || strings.Count(id, id[:1]) == 32 || id == "03000200040005000006000700080009" {
		id = strings.ReplaceAll(tidy(machineID), "-", "")
	}
	if len(id) < 12 {
		return ""
	}
	return "PC-" + id[:min(32, len(id))]
}
