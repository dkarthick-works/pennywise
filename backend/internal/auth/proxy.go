package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"

	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
)

// Proxy forwards /api/auth/* requests to the external Goauth service, relaying
// request/response bodies and (crucially) the HttpOnly refresh-token cookie via
// Set-Cookie. This keeps the browser talking to a single origin.
//
// After a successful login or refresh, the issued access token is passed to
// onToken (if set) before the response reaches the client; an onToken error
// fails the request, so a session never starts for an unprovisioned user.
type Proxy struct {
	rp     *httputil.ReverseProxy
	target *url.URL
}

func NewProxy(goauthBaseURL string, onToken func(ctx context.Context, accessToken string) error) (*Proxy, error) {
	target, err := url.Parse(goauthBaseURL)
	if err != nil {
		return nil, err
	}
	rp := httputil.NewSingleHostReverseProxy(target)
	rp.Transport = otelhttp.NewTransport(http.DefaultTransport)

	// Rewrite "/api/auth/login" → "<goauth>/auth/login" on the way out.
	orig := rp.Director
	rp.Director = func(r *http.Request) {
		orig(r)
		r.URL.Path = strings.Replace(r.URL.Path, "/api/auth", "/auth", 1)
		r.Host = target.Host
		if issuesToken(r) {
			// Keep the token response uncompressed so it can be read below.
			r.Header.Del("Accept-Encoding")
		}
	}

	// Rewrite Set-Cookie headers on the way back so the browser's cookie
	// path matches the proxied URL space (/api/auth, not /auth).
	// Goauth sets Path=/auth; we need Path=/api/auth so the browser sends
	// the refresh-token cookie to /api/auth/refresh.
	rp.ModifyResponse = func(resp *http.Response) error {
		if onToken != nil && resp.StatusCode == http.StatusOK && issuesToken(resp.Request) {
			token, err := readAccessToken(resp)
			if err != nil {
				return err
			}
			if err := onToken(resp.Request.Context(), token); err != nil {
				return err
			}
		}
		cookies := resp.Header["Set-Cookie"]
		if len(cookies) == 0 {
			return nil
		}
		rewritten := make([]string, 0, len(cookies))
		for _, c := range cookies {
			c = rewriteCookiePath(c, "/auth", "/api/auth")
			rewritten = append(rewritten, c)
		}
		resp.Header["Set-Cookie"] = rewritten
		return nil
	}

	return &Proxy{rp: rp, target: target}, nil
}

func (p *Proxy) Handler() http.Handler { return p.rp }

// issuesToken reports whether an outbound Goauth request returns an access
// token on success (login and refresh).
func issuesToken(r *http.Request) bool {
	return r.Method == http.MethodPost && (r.URL.Path == "/auth/login" || r.URL.Path == "/auth/refresh")
}

// readAccessToken extracts access_token from a token response and restores the
// body so it is still relayed to the client unchanged.
func readAccessToken(resp *http.Response) (string, error) {
	body, err := io.ReadAll(resp.Body)
	resp.Body.Close()
	if err != nil {
		return "", err
	}
	resp.Body = io.NopCloser(bytes.NewReader(body))
	var tr struct {
		AccessToken string `json:"access_token"`
	}
	if err := json.Unmarshal(body, &tr); err != nil || tr.AccessToken == "" {
		return "", errors.New("goauth token response has no access_token")
	}
	return tr.AccessToken, nil
}

// rewriteCookiePath replaces the Path attribute value in a Set-Cookie string.
// It handles both exact matches (Path=/auth) and prefix matches (Path=/auth/refresh).
func rewriteCookiePath(cookie, from, to string) string {
	parts := strings.Split(cookie, ";")
	for i, part := range parts {
		trimmed := strings.TrimSpace(part)
		if strings.HasPrefix(strings.ToLower(trimmed), "path=") {
			pathVal := strings.TrimSpace(trimmed[5:])
			if pathVal == from || strings.HasPrefix(pathVal, from+"/") {
				newPath := to + pathVal[len(from):]
				// Preserve leading whitespace of the original segment.
				prefix := part[:len(part)-len(strings.TrimLeft(part, " \t"))]
				parts[i] = prefix + "Path=" + newPath
			}
		}
	}
	return strings.Join(parts, ";")
}
