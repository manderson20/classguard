// Command release makes the key for updates, and release.json for the server.
//
//	go run ./release key                 a new pair of keys
//	go run ./release make <folder>       release.json for the programs in there
//	go run ./release check <folder>      whether that one is signed with release-key.pub
//
// With the private key in CLASSGUARD_SIGNING_KEY, make also signs them.
package main

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"

	"github.com/manderson20/classguard/pc-app/internal"
	"github.com/manderson20/classguard/pc-app/internal/core"
)

type file struct {
	SHA256    string `json:"sha256"`
	Signature string `json:"signature,omitempty"`
}

func main() {
	log.SetFlags(0)
	switch {
	case len(os.Args) == 2 && os.Args[1] == "key":
		public, private, err := ed25519.GenerateKey(nil)
		check(err)
		fmt.Printf("public  %s\nprivate %s\n", base64.StdEncoding.EncodeToString(public), base64.StdEncoding.EncodeToString(private.Seed()))
	case len(os.Args) == 3 && os.Args[1] == "make":
		makeRelease(os.Args[2])
	case len(os.Args) == 3 && os.Args[1] == "check":
		checkRelease(os.Args[2])
	default:
		log.Fatal("use: release key, release make <folder>, or release check <folder>")
	}
}

func makeRelease(folder string) {
	version := internal.Version
	if v := os.Getenv("VERSION"); v != "" {
		version = v
	}
	files := map[string]file{}
	for platform, name := range map[string]string{"windows-amd64": "classguard.exe", "linux-amd64": "classguard"} {
		data, err := os.ReadFile(filepath.Join(folder, name))
		check(err)
		sum := sha256.Sum256(data)
		f := file{SHA256: hex.EncodeToString(sum[:])}
		if secret := os.Getenv("CLASSGUARD_SIGNING_KEY"); secret != "" {
			seed, err := base64.StdEncoding.DecodeString(secret)
			if err != nil || len(seed) != ed25519.SeedSize {
				log.Fatal("CLASSGUARD_SIGNING_KEY is not a key made by: release key")
			}
			f.Signature = base64.StdEncoding.EncodeToString(ed25519.Sign(ed25519.NewKeyFromSeed(seed), core.SignedText(version, platform, f.SHA256)))
		}
		files[platform] = f
	}
	data, err := json.MarshalIndent(map[string]any{"version": version, "files": files}, "", "  ")
	check(err)
	check(os.WriteFile(filepath.Join(folder, "release.json"), append(data, '\n'), 0o644))
}

func checkRelease(folder string) {
	key, err := os.ReadFile("release-key.pub")
	check(err)
	public, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(key)))
	if err != nil || len(public) != ed25519.PublicKeySize {
		log.Fatal("release-key.pub is not a key")
	}
	data, err := os.ReadFile(filepath.Join(folder, "release.json"))
	check(err)
	var release struct {
		Version string
		Files   map[string]file
	}
	check(json.Unmarshal(data, &release))
	if len(release.Files) != 2 {
		log.Fatal("release.json doesn't have both programs")
	}
	for platform, f := range release.Files {
		signature, err := base64.StdEncoding.DecodeString(f.Signature)
		if err != nil || !ed25519.Verify(public, core.SignedText(release.Version, platform, f.SHA256), signature) {
			log.Fatalf("%s is not signed with the key in release-key.pub", platform)
		}
	}
	fmt.Println("Signed with the key in release-key.pub.")
}

func check(err error) {
	if err != nil {
		log.Fatal(err)
	}
}
