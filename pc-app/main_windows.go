package main

import (
	"log"
	"net/url"
	"os"
	"slices"

	"github.com/manderson20/classguard/pc-app/internal/agent"
	"github.com/manderson20/classguard/pc-app/internal/service"
	"github.com/manderson20/classguard/pc-app/internal/windows"
)

func useConsole() { windows.UseConsole() }

func run(command string, args []string) {
	switch command {
	case "service":
		logTo(windows.DataFolder())
		if windows.RunService() != nil {
			os.Exit(1)
		}
	case "agent":
		check(agent.Run(windows.NewDesk(), os.Stdin, os.Stdout))
	case "uninstall":
		quiet := options(args, &service.Config{})
		if !windows.IsElevated() {
			fail(quiet, windows.Elevate(append([]string{"uninstall"}, args...)))
			return
		}
		if !quiet && !windows.Ask("Remove ClassGuard from this PC? Teachers won't be able to see or lock it any more.", true, false) {
			return
		}
		fail(quiet, windows.Uninstall())
		if !quiet {
			windows.Ask("ClassGuard was removed.", false, false)
		}
	default:
		// The file from the school's server, by double-click or with /quiet.
		if command != "install" && command != "" {
			args = append([]string{command}, args...)
		}
		install(args)
	}
}

func install(args []string) {
	program, config, err := setup()
	quiet := options(args, &config)
	fail(quiet, err)
	if config.Check() != nil {
		if quiet {
			log.Fatal("this file has no school settings in it")
		}
		windows.Ask("This file doesn't know your school's server. Download the installer from your ClassGuard server, under Device Fleet > Windows & Linux App.", false, true)
		os.Exit(1)
	}
	server, _ := url.Parse(config.ServerURL)
	if !slices.Contains(args, "--confirmed") {
		if !quiet && !windows.Ask("Install ClassGuard on this PC?\n\nIt connects to "+server.Hostname()+".", true, false) {
			os.Exit(1)
		}
		args = append(args, "--confirmed")
	}
	if !windows.IsElevated() {
		fail(quiet, windows.Elevate(append([]string{"install"}, args...)))
		return
	}
	said, err := windows.Install(config, program)
	fail(quiet, err)
	if quiet {
		log.Print(said)
	} else {
		windows.Ask(said, false, false)
	}
}

func fail(quiet bool, err error) {
	if err == nil {
		return
	}
	if !quiet {
		windows.Ask("Something went wrong: "+err.Error()+".", false, true)
	}
	log.Fatal(err)
}
