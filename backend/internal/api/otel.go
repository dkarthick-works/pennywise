package api

import (
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"
)

// otelMiddleware traces every /api request. Spans are named by the chi route
// pattern ("PATCH /api/transactions/{id}"), never the raw URL. Bodies, headers
// and query strings are not recorded. /health and the SPA are skipped.
func otelMiddleware(next http.Handler) http.Handler {
	named := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(w, r)
		// chi fills the route pattern while routing, so read it afterwards.
		route := chi.RouteContext(r.Context()).RoutePattern()
		if route == "" {
			return
		}
		span := trace.SpanFromContext(r.Context())
		span.SetName(r.Method + " " + route)
		attrs := []attribute.KeyValue{attribute.String("http.route", route)}
		span.SetAttributes(append(attrs, attribute.String("request.id", middleware.GetReqID(r.Context())))...)
		if l, ok := otelhttp.LabelerFromContext(r.Context()); ok {
			l.Add(attrs...) // per-route request metrics
		}
	})
	return otelhttp.NewHandler(named, "http.request",
		otelhttp.WithFilter(func(r *http.Request) bool { return strings.HasPrefix(r.URL.Path, "/api/") }),
		otelhttp.WithSpanNameFormatter(func(_ string, r *http.Request) string { return r.Method }),
	)
}
