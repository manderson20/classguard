package main

import (
	"bytes"
	"encoding/binary"
	"testing"
)

// The server writes this in windowsInstaller (backend/src/services/pcApp.js).
func TestSettingsAtTheEndOfTheInstaller(t *testing.T) {
	program := []byte("MZ program")
	settings := []byte(`{"server_url":"https://classguard.example.org","enrollment_key":"abc"}`)
	file := append(bytes.Clone(program), settings...)
	file = binary.LittleEndian.AppendUint32(file, uint32(len(settings)))
	file = append(file, mark...)
	got, config := split(file)
	if !bytes.Equal(got, program) || config.ServerURL != "https://classguard.example.org" || config.EnrollmentKey != "abc" {
		t.Errorf("%q %+v", got, config)
	}
	if got, config := split(program); !bytes.Equal(got, program) || config.ServerURL != "" {
		t.Errorf("%q %+v", got, config)
	}
	// A length that points outside the file.
	bad := append(append(bytes.Clone(program), 0xff, 0xff, 0xff, 0xff), mark...)
	if got, _ := split(bad); !bytes.Equal(got, bad) {
		t.Error("a broken end was cut off")
	}
}
