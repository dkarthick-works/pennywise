package api

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5/middleware"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/log"
	"go.opentelemetry.io/otel/metric"
	"go.opentelemetry.io/otel/trace"

	"github.com/ledger/backend/internal/db"
)

const subscriptionScope = "pennywise.subscriptions"

type subscriptionTelemetry struct {
	operations metric.Int64Counter
	duration   metric.Float64Histogram
	postings   metric.Int64Counter
	duplicates metric.Int64Counter
}

func newSubscriptionTelemetry() (subscriptionTelemetry, error) {
	m := otel.Meter(subscriptionScope)
	ops, e1 := m.Int64Counter("subscription.operations")
	duration, e2 := m.Float64Histogram("subscription.operation.duration", metric.WithUnit("s"))
	postings, e3 := m.Int64Counter("subscription.postings")
	duplicates, e4 := m.Int64Counter("subscription.duplicates_prevented")
	return subscriptionTelemetry{ops, duration, postings, duplicates}, errors.Join(e1, e2, e3, e4)
}

// Event names and attributes are controlled by the application. Never pass
// bodies, raw errors, URLs, request headers or transaction details to this sink.
func subscriptionLog(ctx context.Context, level log.Severity, event string, attrs ...attribute.KeyValue) {
	var r log.Record
	r.SetTimestamp(time.Now())
	r.SetEventName(event)
	r.SetBody(attribute.StringValue(event))
	r.SetSeverity(level)
	r.SetSeverityText(level.String())
	r.AddAttributes(attrs...)
	// Retain trace correlation even when a caller disconnected or shutdown began.
	otel.Logger(subscriptionScope).Emit(context.WithoutCancel(ctx), r)
}

type subscriptionOpKey struct{}

type subscriptionOp struct {
	telemetry              subscriptionTelemetry
	name, stage, frequency string
	start                  time.Time
	id                     uuid.UUID
	attrs                  []attribute.KeyValue
	pending                []postingEvent
}

type postingEvent struct {
	action, frequency string
	catchUp, clamped  bool
}

func (t subscriptionTelemetry) start(name string) *subscriptionOp {
	return &subscriptionOp{telemetry: t, name: name, start: time.Now()}
}

func (op *subscriptionOp) identify(sub db.Subscription) {
	op.id = sub.ID
	op.frequency = sub.Frequency
}

func (op *subscriptionOp) finish(ctx context.Context, outcome string) {
	elapsed := time.Since(op.start)
	labels := metric.WithAttributes(attribute.String("operation", op.name), attribute.String("outcome", outcome))
	op.telemetry.operations.Add(ctx, 1, labels)
	op.telemetry.duration.Record(ctx, elapsed.Seconds(), labels)
	level := log.SeverityInfo
	span := trace.SpanFromContext(ctx)
	switch outcome {
	case "idle":
		level = log.SeverityDebug
	case "failed":
		level = log.SeverityError
		if op.name == "renewal" || op.name == "sweep" {
			op.attrs = append(op.attrs, attribute.Bool("subscription.retry_next_poll", true))
		}
		span.SetStatus(codes.Error, op.stage)
	case "rejected":
		level = log.SeverityWarn
	}
	attrs := append(op.attrs,
		attribute.String("subscription.outcome", outcome),
		attribute.Float64("duration.ms", float64(elapsed)/float64(time.Millisecond)))
	if op.stage != "" {
		attrs = append(attrs, attribute.String("subscription.stage", op.stage))
	}
	if op.id != uuid.Nil {
		attrs = append(attrs, attribute.String("subscription.id", op.id.String()))
	}
	if frequencyMonths[op.frequency] > 0 {
		attrs = append(attrs, attribute.String("subscription.frequency", op.frequency))
	}
	if op.stage == "duplicate_name" || op.stage == "already_billed" || op.stage == "already_advanced" {
		op.telemetry.duplicates.Add(ctx, 1, metric.WithAttributes(attribute.String("reason", op.stage)))
	}
	span.SetAttributes(attrs...)
	subscriptionLog(ctx, level, "subscription."+op.name, attrs...)
}

// Wrap auth and recovery, not just the successful handler path. Only a fixed
// operation name and status are recorded for malformed or unauthorized requests.
func (t subscriptionTelemetry) observeHTTP(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/subscriptions" && !strings.HasPrefix(r.URL.Path, "/api/subscriptions/") {
			next.ServeHTTP(w, r)
			return
		}
		name := map[string]string{"GET": "list", "POST": "create", "PUT": "update", "DELETE": "stop"}[r.Method]
		if name == "" {
			name = "request"
		}
		op := t.start(name)
		op.stage = "route"
		ctx := context.WithValue(r.Context(), subscriptionOpKey{}, op)
		ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
		next.ServeHTTP(ww, r.WithContext(ctx))
		status := ww.Status()
		outcome := "success"
		switch {
		case status == 401 || status == 403:
			op.stage = "authentication"
			outcome = "rejected"
		case status >= 500 || status == 0:
			outcome = "failed"
		case status >= 400:
			outcome = "rejected"
		}
		if outcome == "failed" && ctx.Err() != nil {
			outcome = "cancelled"
		}
		op.attrs = append(op.attrs, attribute.Int("http.response.status_code", status))
		op.finish(ctx, outcome)
	})
}

func subscriptionRequest(r *http.Request) *subscriptionOp {
	return r.Context().Value(subscriptionOpKey{}).(*subscriptionOp)
}

func (op *subscriptionOp) reject(w http.ResponseWriter, stage, message string) {
	op.stage = stage
	writeErr(w, http.StatusBadRequest, message)
}

// Never use err.Error() here: driver messages can contain the values of a
// constraint, the statement or connection details.
func (op *subscriptionOp) failure(err error) {
	var pgErr *pgconn.PgError
	kind := "internal"
	switch {
	case errors.Is(err, context.Canceled):
		kind = "cancelled"
	case errors.Is(err, context.DeadlineExceeded):
		kind = "timeout"
	case errors.Is(err, pgx.ErrNoRows):
		kind = "not_found"
	case errors.As(err, &pgErr):
		kind = "postgres"
	case pgconn.SafeToRetry(err):
		kind = "connection"
	}
	op.attrs = append(op.attrs, attribute.String("error.type", kind))
}

// Buffer per-bill outcomes, including any catch-up done before an edit/stop.
// A failed link, cursor advance or COMMIT must never count as a successful bill.
func (op *subscriptionOp) transact(ctx context.Context, s *Server, fn func(*db.Queries) error) error {
	op.stage = "begin"
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if err := fn(s.q.WithTx(tx)); err != nil {
			return err
		}
		op.stage = "commit"
		return nil
	})
	if err != nil {
		op.failure(err)
		state := "aborted"
		if op.stage == "commit" {
			state = "commit_unconfirmed"
		} else if op.stage == "begin" {
			state = "not_started"
		}
		op.attrs = append(op.attrs, attribute.String("subscription.transaction", state),
			attribute.Int("subscription.unconfirmed_count", len(op.pending)))
		return err
	}
	op.attrs = append(op.attrs, attribute.String("subscription.transaction", "committed"), attribute.Int("subscription.posting_count", len(op.pending)))
	for i, p := range op.pending {
		attrs := []attribute.KeyValue{
			attribute.String("subscription.action", p.action),
			attribute.String("subscription.frequency", p.frequency),
			attribute.Bool("subscription.catch_up", p.catchUp),
			attribute.Bool("subscription.clamped", p.clamped),
			attribute.String("subscription.source", op.name),
		}
		op.telemetry.postings.Add(ctx, 1, metric.WithAttributes(attrs...))
		if p.action == "matched" {
			op.telemetry.duplicates.Add(ctx, 1, metric.WithAttributes(attribute.String("reason", "matched_expense")))
		}
		attrs = append(attrs, attribute.String("subscription.id", op.id.String()), attribute.Int("subscription.sequence", i+1))
		subscriptionLog(ctx, log.SeverityInfo, "subscription.posting", attrs...)
		trace.SpanFromContext(ctx).AddEvent("subscription.posting", trace.WithAttributes(attrs...))
	}
	return nil
}
