package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"os/signal"
	"syscall"

	"github.com/manderson20/classguard/pc-app/internal/agent"
	"github.com/manderson20/classguard/pc-app/internal/linux"
	"github.com/manderson20/classguard/pc-app/internal/service"
)

func useConsole() {}

func run(command string, args []string) {
	if os.Getuid() != 0 {
		log.Fatal("run this with sudo")
	}
	switch command {
	case "service":
		s, err := service.New(&linux.Host{}, linux.DataFolder)
		check(err)
		ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
		defer stop()
		// systemd starts it again, whatever the reason.
		check(s.Run(ctx))
	case "agent":
		if len(args) != 2 {
			log.Fatal("the service starts this")
		}
		desk, err := linux.NewDesk(args[0], args[1])
		check(err)
		check(agent.Run(desk, os.Stdin, os.Stdout))
	case "install":
		// The key comes from a file, because others can see what is typed.
		config := service.Config{ServerURL: os.Getenv("CLASSGUARD_SERVER"), EnrollmentKey: os.Getenv("CLASSGUARD_KEY")}
		options(args, &config)
		said, err := linux.Install(config)
		check(err)
		fmt.Println(said)
	case "uninstall":
		check(linux.Uninstall())
		fmt.Println("ClassGuard was removed.")
	default:
		log.Fatal("use the installer from your ClassGuard server, under Device Fleet > Windows & Linux App")
	}
}
