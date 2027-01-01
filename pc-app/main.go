// ClassGuard for Windows and Linux. See README.md.
package main

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"io"
	"log"
	"os"
	"path/filepath"
	"slices"

	"github.com/manderson20/classguard/pc-app/internal"
	"github.com/manderson20/classguard/pc-app/internal/screen"
	"github.com/manderson20/classguard/pc-app/internal/service"
)

func main() {
	log.SetFlags(log.LstdFlags)
	command, args := "", os.Args[1:]
	if len(args) > 0 {
		command, args = args[0], args[1:]
	}
	switch command {
	case "version":
		useConsole()
		fmt.Println(internal.Version)
	case "pictures":
		useConsole()
		check(pictures(args))
	default:
		run(command, args)
	}
}

func check(err error) {
	if err != nil {
		log.Fatal(err)
	}
}

// The server adds a school's settings to the end of the Windows installer: the
// settings, their length and this mark.
const mark = "CLASSGUARD-SETTINGS"

// setup reads this program without the settings, and the settings.
func setup() (program []byte, config service.Config, err error) {
	path, err := os.Executable()
	if err != nil {
		return nil, config, err
	}
	if program, err = os.ReadFile(path); err != nil {
		return nil, config, err
	}
	program, config = split(program)
	return program, config, nil
}

func split(file []byte) ([]byte, service.Config) {
	var config service.Config
	tail := len(file) - len(mark) - 4
	if tail < 0 || string(file[tail+4:]) != mark {
		return file, config
	}
	size := int(binary.LittleEndian.Uint32(file[tail:]))
	if size > tail || json.Unmarshal(file[tail-size:tail], &config) != nil {
		return file, service.Config{}
	}
	return file[:tail-size], config
}

// options are for installing without the school's own file: --server and --key.
func options(args []string, config *service.Config) (quiet bool) {
	for i, arg := range args {
		next := ""
		if i+1 < len(args) {
			next = args[i+1]
		}
		switch arg {
		case "--server":
			config.ServerURL = next
		case "--key":
			config.EnrollmentKey = next
		}
	}
	return slices.Contains(args, "/quiet") || slices.Contains(args, "--quiet")
}

// logTo keeps a log of at most two megabytes.
func logTo(folder string) {
	path := filepath.Join(folder, "classguard.log")
	if info, err := os.Stat(path); err == nil && info.Size() > 1<<20 {
		_ = os.Rename(path, path+".old")
	}
	file, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err == nil {
		log.SetOutput(io.Writer(file))
	}
}

// pictures saves every screen as a picture, to look at without a PC.
func pictures(args []string) error {
	if len(args) != 1 {
		return fmt.Errorf("say which folder to save them in")
	}
	lock := screen.Lock{By: "Terry Teacher"}
	open, wrong, tablet := lock, lock, lock
	open.Open, open.Typed = true, 5
	wrong.Open, wrong.Note = true, "That code didn't work. Check it and try again."
	tablet.Open, tablet.Keys = true, true
	small := lock
	small.Message = "Laptops down, please. We're starting the lab in two minutes."
	size := image.Pt(2880, 1800)
	draw := func(l screen.Lock, size image.Point, scale float64) image.Image {
		img, _ := l.Draw(size, scale, true)
		return img
	}
	for name, img := range map[string]image.Image{
		"lock": draw(lock, size, 2), "lock-code": draw(open, size, 2), "lock-wrong-code": draw(wrong, size, 2), "lock-tablet": draw(tablet, size, 2),
		"lock-small-display": draw(small, image.Pt(1366, 768), 1),
		"notice-blocked-app": screen.Notice("Roblox is blocked by your teacher right now.", 2),
		"notice-chrome-only": screen.Notice("Your school allows only Google Chrome, so Mozilla Firefox was closed.", 2),
		"notice-about":       screen.Notice("ClassGuard is on. During class, teachers can see this screen and lock it. Your school can also see which apps are used, and when.", 2),
		"icon":               screen.Icon(256, false), "icon-watched": screen.Icon(256, true),
	} {
		file, err := os.Create(filepath.Join(args[0], name+".png"))
		if err != nil {
			return err
		}
		if err := png.Encode(file, img); err != nil {
			return err
		}
		if err := file.Close(); err != nil {
			return err
		}
	}
	return nil
}
