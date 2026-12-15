package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"go.opentelemetry.io/otel"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/metric/metricdata"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
	collector "go.opentelemetry.io/proto/otlp/collector/logs/v1"
	logpb "go.opentelemetry.io/proto/otlp/logs/v1"
	"google.golang.org/protobuf/proto"

	"github.com/ledger/backend/internal/config"
	"github.com/ledger/backend/internal/db"
	"github.com/ledger/backend/internal/telemetry"
)

// Decode real OTLP/HTTP batches rather than just testing instrumentation calls.
// Use the logs-only endpoint and in-memory traces/metrics; never export test
// data or credentials to an endpoint configured by the developer.
type subscriptionCapture struct {
	mu       sync.Mutex
	records  []*logpb.LogRecord
	spans    *tracetest.SpanRecorder
	reader   *sdkmetric.ManualReader
	shutdown func(context.Context) error
}

func captureSubscriptions(t *testing.T) *subscriptionCapture {
	t.Helper()
	c := &subscriptionCapture{spans: tracetest.NewSpanRecorder(), reader: sdkmetric.NewManualReader()}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var batch collector.ExportLogsServiceRequest
		body, err := io.ReadAll(r.Body)
		if err != nil || r.URL.Path != "/v1/logs" || proto.Unmarshal(body, &batch) != nil {
			t.Error("invalid OTLP log batch")
			w.WriteHeader(400)
			return
		}
		c.mu.Lock()
		defer c.mu.Unlock()
		for _, resource := range batch.ResourceLogs {
			for _, scope := range resource.ScopeLogs {
				if scope.Scope.GetName() == subscriptionScope {
					c.records = append(c.records, scope.LogRecords...)
				}
			}
		}
		w.Header().Set("Content-Type", "application/x-protobuf")
	}))
	t.Cleanup(server.Close)
	for _, key := range []string{"OTEL_EXPORTER_OTLP_ENDPOINT", "OTEL_EXPORTER_OTLP_HEADERS", "OTEL_EXPORTER_OTLP_LOGS_HEADERS", "OTEL_EXPORTER_OTLP_COMPRESSION", "OTEL_EXPORTER_OTLP_LOGS_COMPRESSION"} {
		t.Setenv(key, "")
	}
	t.Setenv("OTEL_SERVICE_NAME", "subscription-test")
	t.Setenv("OTEL_LOGS_EXPORTER", "otlp")
	t.Setenv("OTEL_EXPORTER_OTLP_LOGS_ENDPOINT", server.URL+"/v1/logs")
	prevLogs, prevTraces, prevMetrics := otel.GetLoggerProvider(), otel.GetTracerProvider(), otel.GetMeterProvider()
	shutdown, err := telemetry.Setup(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	c.shutdown = shutdown
	tp := sdktrace.NewTracerProvider(sdktrace.WithSpanProcessor(c.spans))
	mp := sdkmetric.NewMeterProvider(sdkmetric.WithReader(c.reader))
	otel.SetTracerProvider(tp)
	otel.SetMeterProvider(mp)
	t.Cleanup(func() {
		_ = shutdown(context.Background())
		_ = tp.Shutdown(context.Background())
		_ = mp.Shutdown(context.Background())
		otel.SetLoggerProvider(prevLogs)
		otel.SetTracerProvider(prevTraces)
		otel.SetMeterProvider(prevMetrics)
	})
	return c
}

func (c *subscriptionCapture) flush(t *testing.T, private ...string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := c.shutdown(ctx); err != nil {
		t.Fatal(err)
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.records) == 0 {
		t.Fatal("no logs received")
	}
	for _, r := range c.records {
		for _, secret := range private {
			if strings.Contains(r.String(), secret) {
				t.Errorf("%s leaked private data", r.EventName)
			}
		}
		if strings.HasPrefix(r.EventName, "subscription.worker.") {
			continue
		}
		found := false
		for _, span := range c.spans.Ended() {
			tid, sid := span.SpanContext().TraceID(), span.SpanContext().SpanID()
			if bytes.Equal(tid[:], r.TraceId) && bytes.Equal(sid[:], r.SpanId) {
				found = true
				break
			}
		}
		if !found {
			t.Errorf("%s missing matching trace/span", r.EventName)
		}
	}
}

func (c *subscriptionCapture) count(event, key, value string) int {
	n := 0
	for _, r := range c.records {
		if r.EventName != event {
			continue
		}
		if key == "" {
			n++
			continue
		}
		for _, a := range r.Attributes {
			if a.Key == key && a.Value.GetStringValue() == value {
				n++
			}
		}
	}
	return n
}

func TestSubscriptionLogsAuthAndValidation(t *testing.T) {
	c := captureSubscriptions(t)
	s, err := NewServer(config.Config{JWTSecret: categoryAPITestSecret, JWTUserClaim: "sub", JWTEmailClaim: "email", GoauthBaseURL: "http://127.0.0.1:1"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	const path = "/api/subscriptions"
	if rr := apiRequest(t, s, "secret-token", "GET", path, nil); rr.Code != 401 {
		t.Fatal(rr.Code)
	}
	token := signedTestToken(t, uuid.New())
	invalid := map[string]any{"name": "private-name", "kind": "credit", "amount": 123456.78, "frequency": "sensitive-input"}
	if rr := apiRequest(t, s, token, "POST", path, invalid); rr.Code != 400 {
		t.Fatal(rr.Code)
	}
	if rr := apiRequest(t, s, token, "DELETE", path+"/bad-id", nil); rr.Code != 400 {
		t.Fatal(rr.Code)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	s.RunSubscriptions(ctx)
	c.flush(t, token, "secret-token", "sensitive-input", "private-name", "123456.78", "bad-id", "credit")
	for name, reason := range map[string]string{"list": "authentication", "create": "invalid_frequency", "stop": "invalid_id"} {
		if c.count("subscription."+name, "subscription.stage", reason) != 1 {
			t.Errorf("missing %s log: %s", name, reason)
		}
	}
	for _, event := range []string{"started", "stopped"} {
		if c.count("subscription.worker."+event, "", "") != 1 {
			t.Errorf("missing worker %s", event)
		}
	}
}

func TestSubscriptionLogsCommitAndRetry(t *testing.T) {
	c := captureSubscriptions(t)
	s, pool, token, uid := setupCategoryAPITest(t)
	ctx := context.Background()
	now := time.Date(2028, 1, 1, 0, 0, 0, 0, time.UTC)
	s.now = func() time.Time { return now }
	const path = "/api/subscriptions"
	input := map[string]any{"name": "private-service", "amount": 6543.21, "kind": "credit", "frequency": "monthly", "due_day": 31}
	rr := apiRequest(t, s, token, "POST", path, input)
	var sub subscriptionDTO
	if rr.Code != 201 || json.Unmarshal(rr.Body.Bytes(), &sub) != nil {
		t.Fatal(rr.Body)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO templates(user_id,section,label,position) VALUES($1,'flexible','private-service',0)`, uid); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO transactions(user_id,section,category,amount,txn_date,kind) VALUES
	($1,'flexible','private-service',0,'2028-01-01','cash'),($1,'flexible','private-service',6543.21,'2028-02-29','credit')`, uid); err != nil {
		t.Fatal(err)
	}
	// Updating to an already-used name rolls back three prepared postings.
	input["name"] = "another-private-service"
	input["frequency"] = "yearly"
	input["next_due"] = "2029-05-03"
	if rr := apiRequest(t, s, token, "POST", path, input); rr.Code != 201 {
		t.Fatal(rr.Body)
	}
	now = time.Date(2028, 3, 31, 0, 0, 0, 0, time.UTC)
	if rr := apiRequest(t, s, token, "PUT", path+"/"+sub.ID.String(), input); rr.Code != 409 {
		t.Fatal(rr.Body)
	}
	// Also force the worker to fail mid-catch-up. A retry must report only
	// the three committed bills, never the rolled-back prefix of either run.
	if _, err := pool.Exec(ctx, `INSERT INTO subscription_postings(subscription_id,billing_month)
		VALUES ($1, '2028-02-01')`, sub.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.postSubscriptions(ctx); err == nil {
		t.Fatal("expected posting conflict")
	}
	if _, err := pool.Exec(ctx, "DELETE FROM subscription_postings WHERE subscription_id=$1", sub.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.postSubscriptions(ctx); err != nil {
		t.Fatal(err)
	}
	if err := s.postSubscriptions(ctx); err != nil {
		t.Fatal(err)
	}
	row := db.ListDueSubscriptionsRow{ID: sub.ID, UserID: uid}
	if outcome, err := s.processSubscription(ctx, row, now); err != nil || outcome != "skipped" {
		t.Fatal(outcome, err)
	}
	if rr := apiRequest(t, s, token, "GET", path, nil); rr.Code != 200 {
		t.Fatal(rr.Body)
	}
	if rr := apiRequest(t, s, token, "DELETE", path+"/"+sub.ID.String(), nil); rr.Code != 204 {
		t.Fatal(rr.Body)
	}
	if outcome, err := s.processSubscription(ctx, row, now); err != nil || outcome != "skipped" {
		t.Fatal(outcome, err)
	}
	ctxCancelled, cancel := context.WithCancel(ctx)
	cancel()
	if err := s.postSubscriptions(ctxCancelled); err == nil {
		t.Fatal("expected cancellation")
	}
	c.flush(t, token, "private-service", "6543.21", "credit", "cash", "2029-05-03", uid.String())
	for _, action := range []string{"created", "matched", "template_filled"} {
		if c.count("subscription.posting", "subscription.action", action) != 1 {
			t.Errorf("want one committed %s", action)
		}
	}
	for _, check := range [][3]string{
		{"update", "stage", "duplicate_name"}, {"update", "transaction", "aborted"},
		{"renewal", "outcome", "failed"}, {"renewal", "stage", "link_posting"},
		{"sweep", "outcome", "failed"}, {"sweep", "outcome", "idle"},
		{"renewal", "outcome", "success"}, {"renewal", "stage", "already_advanced"}, {"renewal", "stage", "no_longer_active"},
		{"sweep", "outcome", "success"}, {"sweep", "outcome", "cancelled"}, {"list", "outcome", "success"}, {"stop", "outcome", "success"},
	} {
		if c.count("subscription."+check[0], "subscription."+check[1], check[2]) != 1 {
			t.Errorf("missing %v", check)
		}
	}
	var late, clamped int
	for _, record := range c.records {
		if record.EventName != "subscription.posting" {
			continue
		}
		for _, a := range record.Attributes {
			if a.Key == "subscription.catch_up" && a.Value.GetBoolValue() {
				late++
			}
			if a.Key == "subscription.clamped" && a.Value.GetBoolValue() {
				clamped++
			}
		}
	}
	if late != 2 || clamped != 1 {
		t.Errorf("catch-up bills = %d, clamped = %d", late, clamped)
	}
	var data metricdata.ResourceMetrics
	if err := c.reader.Collect(ctx, &data); err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, sm := range data.ScopeMetrics {
		for _, m := range sm.Metrics {
			seen[m.Name] = true
			if m.Name == "subscription.postings" {
				var n int64
				for _, p := range m.Data.(metricdata.Sum[int64]).DataPoints {
					n += p.Value
				}
				if n != 3 {
					t.Errorf("posting counter %d, want 3", n)
				}
			}
			if strings.Contains(fmt.Sprint(m.Data), sub.ID.String()) {
				t.Error("ID in metric attributes")
			}
		}
	}
	for _, name := range []string{"operations", "operation.duration", "postings", "duplicates_prevented"} {
		if !seen["subscription."+name] {
			t.Errorf("missing metric %s", name)
		}
	}
}
