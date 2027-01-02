// Command testserver stands in for a ClassGuard server when the app is tried on
// a real machine: the tests tell it what a teacher does, and read what the PC
// sent. Never part of the app.
//
//	go run ./testserver <key> <folder for pictures>
package main

import (
	"crypto/pbkdf2"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Code is the staff member's override code in these tests.
const code = "abcdefgh2"

type object = map[string]any

var (
	mu       sync.Mutex
	rev      int
	control  = object{"lock": nil, "blocked_apps": []any{}, "chrome_only": false, "test": nil}
	wanted   = object{}
	offer    = object{"version": nil}
	files    = map[string]string{}
	got      = object{"overrides": []any{}, "app_use": []any{}}
	pictures int
)

func main() {
	key, folder := os.Args[1], os.Args[2]
	hash, err := pbkdf2.Key(sha256.New, code, []byte("salt"), 1000, 32)
	if err != nil {
		log.Fatal(err)
	}
	answer := func(w http.ResponseWriter, v any) { _ = json.NewEncoder(w).Encode(v) }
	pc := func(path string, f func(w http.ResponseWriter, body object)) {
		http.HandleFunc("POST /api/v1/pc-app/"+path, func(w http.ResponseWriter, r *http.Request) {
			var body object
			if r.Header.Get("X-ClassGuard-Key") != key || len(r.Header.Get("X-ClassGuard-Device-Key")) != 64 {
				w.WriteHeader(401)
				return
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				w.WriteHeader(400)
				return
			}
			f(w, body)
		})
	}
	pc("check-in", func(w http.ResponseWriter, body object) {
		mu.Lock()
		defer mu.Unlock()
		received := ""
		if use, ok := body["app_use"].(object); ok {
			received, _ = use["batch"].(string)
			got["app_use"] = append(got["app_use"].([]any), use)
		}
		delete(body, "app_use")
		got["check_in"] = body
		sum := sha256.Sum256([]byte(hex.EncodeToString(hash) + ":" + body["serial_number"].(string)))
		answer(w, object{
			"staff_codes":    object{"salt": "salt", "rounds": 1000, "lock": []string{hex.EncodeToString(sum[:])}},
			"record_app_use": true, "app_use_received": received, "server_time": float64(time.Now().UnixMilli()) / 1000,
		})
	})
	pc("live", func(w http.ResponseWriter, body object) {
		for range 50 {
			mu.Lock()
			if body["rev"] != "r"+strconv.Itoa(rev) || len(wanted) > 0 {
				a := object{"rev": "r" + strconv.Itoa(rev)}
				for k, v := range control {
					a[k] = v
				}
				for k, v := range wanted {
					a[k] = v
				}
				wanted = object{}
				mu.Unlock()
				answer(w, a)
				return
			}
			mu.Unlock()
			time.Sleep(100 * time.Millisecond)
		}
		answer(w, object{"rev": body["rev"], "blocked_apps": []any{}})
	})
	pc("reply", func(w http.ResponseWriter, body object) {
		mu.Lock()
		defer mu.Unlock()
		if screen, ok := body["screen"].(object); ok {
			_, data, _ := strings.Cut(screen["data_url"].(string), ",")
			jpeg, _ := base64.StdEncoding.DecodeString(data)
			pictures++
			got["pictures"] = pictures
			_ = os.WriteFile(filepath.Join(folder, "live-"+strconv.Itoa(pictures)+".jpg"), jpeg, 0o644)
		}
		if apps, ok := body["apps"]; ok {
			got["apps"] = apps
		}
		answer(w, object{"ok": true})
	})
	pc("override", func(w http.ResponseWriter, body object) {
		mu.Lock()
		defer mu.Unlock()
		got["overrides"] = append(got["overrides"].([]any), body)
		answer(w, object{"ok": true})
	})
	http.HandleFunc("GET /api/v1/pc-app/update", func(w http.ResponseWriter, _ *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		answer(w, offer)
	})
	http.HandleFunc("GET /api/v1/pc-app/download/{platform}", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		path := files[r.PathValue("platform")]
		mu.Unlock()
		http.ServeFile(w, r, path)
	})

	// For the tests.
	http.HandleFunc("GET /test", func(w http.ResponseWriter, _ *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		answer(w, got)
	})
	http.HandleFunc("POST /test", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Control, Wanted, Offer object
			Files                  map[string]string
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			http.Error(w, err.Error(), 400)
			return
		}
		mu.Lock()
		defer mu.Unlock()
		for k, v := range body.Control {
			control[k] = v
			rev++
		}
		if body.Wanted != nil {
			wanted = body.Wanted
		}
		if body.Offer != nil {
			offer = body.Offer
		}
		if body.Files != nil {
			files = body.Files
		}
		answer(w, object{"ok": true})
	})
	log.Fatal(http.ListenAndServe("127.0.0.1:8088", nil))
}
