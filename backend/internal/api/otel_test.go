package api

import (
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"go.opentelemetry.io/otel"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
	"go.opentelemetry.io/otel/trace"

	"github.com/ledger/backend/internal/config"
)

// TestEveryRouteIsTraced walks the real router, so any endpoint added later is
// covered automatically. Each /api route must produce exactly one server span
// named "METHOD pattern", and no attribute may carry the bearer token.
func TestEveryRouteIsTraced(t *testing.T) {
	rec := tracetest.NewSpanRecorder()
	prev := otel.GetTracerProvider()
	otel.SetTracerProvider(sdktrace.NewTracerProvider(sdktrace.WithSpanProcessor(rec)))
	t.Cleanup(func() { otel.SetTracerProvider(prev) })

	// No DB: every protected route is rejected by auth before touching the pool,
	// and the auth proxy points at a closed port (502). The span is still named.
	srv, err := NewServer(config.Config{GoauthBaseURL: "http://127.0.0.1:1", JWTSecret: "test"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	router := srv.Router()
	const secret = "secret-token-must-not-leak"
	param := regexp.MustCompile(`\{[^}]+\}`)

	routes := 0
	err = chi.Walk(router.(chi.Routes), func(method, route string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
		if !strings.HasPrefix(route, "/api/") {
			return nil
		}
		routes++
		before := len(rec.Ended())
		path := strings.ReplaceAll(param.ReplaceAllString(route, "x"), "*", "x")
		req := httptest.NewRequest(method, path, nil)
		req.Header.Set("Authorization", "Bearer "+secret)
		router.ServeHTTP(httptest.NewRecorder(), req)

		var server []sdktrace.ReadOnlySpan
		for _, s := range rec.Ended()[before:] {
			if s.SpanKind() == trace.SpanKindServer {
				server = append(server, s)
			}
			for _, a := range s.Attributes() {
				if strings.Contains(a.Value.String(), secret) {
					t.Errorf("%s %s: attribute %s leaks the bearer token", method, route, a.Key)
				}
			}
		}
		if len(server) != 1 {
			t.Errorf("%s %s: want 1 server span, got %d", method, route, len(server))
			return nil
		}
		if want := method + " " + route; server[0].Name() != want {
			t.Errorf("%s %s: span named %q, want %q", method, route, server[0].Name(), want)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if routes < 100 {
		t.Fatalf("walked only %d /api routes; router walk is broken", routes)
	}

	before := len(rec.Ended())
	router.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/health", nil))
	if n := len(rec.Ended()) - before; n != 0 {
		t.Errorf("/health should not be traced, got %d spans", n)
	}
}
