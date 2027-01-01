package service

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"time"
)

// server is the school's ClassGuard server.
type server struct {
	config    Config
	deviceKey string
	client    http.Client
}

type statusError int

func (e statusError) Error() string { return fmt.Sprintf("the server answered %d", int(e)) }

func (s *server) send(ctx context.Context, method, path string, body io.Reader) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, method, s.config.ServerURL+"/api/v1/pc-app/"+path, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-ClassGuard-Key", s.config.EnrollmentKey)
	req.Header.Set("X-ClassGuard-Device-Key", s.deviceKey)
	res, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 100<<20))
	if err == nil && res.StatusCode != http.StatusOK {
		err = statusError(res.StatusCode)
	}
	return data, err
}

func (s *server) post(ctx context.Context, path string, timeout time.Duration, body, answer any) error {
	data, err := json.Marshal(body)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	data, err = s.send(ctx, "POST", path, bytes.NewReader(data))
	if err != nil || answer == nil {
		return err
	}
	return json.Unmarshal(data, answer)
}

func (s *server) get(ctx context.Context, path string, query url.Values, timeout time.Duration) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	return s.send(ctx, "GET", path+"?"+query.Encode(), nil)
}
