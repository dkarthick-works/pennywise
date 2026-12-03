package auth

import (
	"compress/gzip"
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRewriteCookiePathPreservesAttributes(t *testing.T) {
	t.Parallel()

	input := "refresh=secret; pAtH=/auth; Max-Age=2592000; Expires=Tue, 22 Sep 2026 10:00:00 GMT; HttpOnly; Secure; SameSite=Lax; Domain=deeka.work"
	got := rewriteCookiePath(input, "/auth", "/api/auth")
	want := "refresh=secret; Path=/api/auth; Max-Age=2592000; Expires=Tue, 22 Sep 2026 10:00:00 GMT; HttpOnly; Secure; SameSite=Lax; Domain=deeka.work"
	if got != want {
		t.Fatalf("rewriteCookiePath() = %q, want %q", got, want)
	}
}

func TestRewriteCookiePathHandlesNestedAndUnrelatedPaths(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		in   string
		want string
	}{
		{"nested", "refresh=x; Path=/auth/refresh; HttpOnly", "refresh=x; Path=/api/auth/refresh; HttpOnly"},
		{"deletion", "refresh=; Path=/auth; Max-Age=0", "refresh=; Path=/api/auth; Max-Age=0"},
		{"root unchanged", "refresh=x; Path=/; HttpOnly", "refresh=x; Path=/; HttpOnly"},
		{"missing unchanged", "refresh=x; HttpOnly", "refresh=x; HttpOnly"},
	}
	for _, tt := range tests {
		tt := tt
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			if got := rewriteCookiePath(tt.in, "/auth", "/api/auth"); got != tt.want {
				t.Fatalf("rewriteCookiePath() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestProxyForwardsRefreshCookieAndRewritesResponseCookies(t *testing.T) {
	t.Parallel()

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/auth/refresh" {
			t.Errorf("upstream path = %q, want /auth/refresh", r.URL.Path)
		}
		if cookie, err := r.Cookie("refresh"); err != nil || cookie.Value != "old" {
			t.Errorf("upstream refresh cookie = %#v, %v", cookie, err)
		}
		w.Header().Add("Set-Cookie", "refresh=new; Path=/auth; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax")
		w.Header().Add("Set-Cookie", "other=value; Path=/auth/metadata; HttpOnly")
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	proxy, err := NewProxy(upstream.URL, nil)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/auth/refresh", strings.NewReader("{}"))
	req.AddCookie(&http.Cookie{Name: "refresh", Value: "old", Path: "/api/auth"})
	rec := httptest.NewRecorder()

	proxy.Handler().ServeHTTP(rec, req)

	got := rec.Result().Header.Values("Set-Cookie")
	want := []string{
		"refresh=new; Path=/api/auth; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax",
		"other=value; Path=/api/auth/metadata; HttpOnly",
	}
	if len(got) != len(want) {
		t.Fatalf("Set-Cookie count = %d, want %d: %v", len(got), len(want), got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("Set-Cookie[%d] = %q, want %q", i, got[i], want[i])
		}
	}
}

func TestProxyPassesIssuedTokenToHookAndRelaysBody(t *testing.T) {
	t.Parallel()

	const body = `{"access_token":"tok-123","token_type":"Bearer"}`
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Compress whenever allowed, like a real server might.
		if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
			w.Header().Set("Content-Encoding", "gzip")
			gz := gzip.NewWriter(w)
			_, _ = gz.Write([]byte(body))
			_ = gz.Close()
			return
		}
		_, _ = w.Write([]byte(body))
	}))
	defer upstream.Close()

	var got string
	proxy, err := NewProxy(upstream.URL, func(_ context.Context, tok string) error { got = tok; return nil })
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader("{}"))
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	proxy.Handler().ServeHTTP(rec, req)

	if got != "tok-123" {
		t.Fatalf("hook token = %q, want tok-123", got)
	}
	if rec.Code != http.StatusOK || rec.Body.String() != body {
		t.Fatalf("response = %d %q, want 200 %q", rec.Code, rec.Body.String(), body)
	}
}

func TestProxyFailsLoginWhenHookFails(t *testing.T) {
	t.Parallel()

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"access_token":"tok"}`))
	}))
	defer upstream.Close()

	proxy, err := NewProxy(upstream.URL, func(context.Context, string) error { return errors.New("db down") })
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	proxy.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/auth/refresh", nil))

	if rec.Code != http.StatusBadGateway || strings.Contains(rec.Body.String(), "tok") {
		t.Fatalf("response = %d %q, want 502 without token", rec.Code, rec.Body.String())
	}
}

func TestProxySkipsHookForOtherAuthRoutes(t *testing.T) {
	t.Parallel()

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"message":"ok"}`))
	}))
	defer upstream.Close()

	proxy, err := NewProxy(upstream.URL, func(context.Context, string) error {
		t.Error("hook called for signup")
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	proxy.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/auth/signup", strings.NewReader("{}")))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
}
