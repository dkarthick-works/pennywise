# OpenTelemetry Plan (Backend)

Branch: `feat/opentelemetry`
Backend for viewing data: Grafana Cloud (Tempo for traces, Prometheus for metrics). Jaeger can be used locally.
Status: implemented on branch; Grafana Cloud hookup (A11) pending

**Verification used:** endpoint rows are ticked from `TestEveryRouteIsTraced` (`internal/api/otel_test.go`), which walks the real router and asserts each route emits exactly one span named `METHOD pattern` and that the bearer token never appears in any attribute. DB child spans and `user.id` were checked end-to-end in local Jaeger on a sample of routes. Background spans were checked in Jaeger (`sms.retention_sweep`); `sms.process_job` was checked by build and code review only, because the SMS AI worker needs OpenRouter credentials.

**How to use this file:** tick `[x]` as each item is done *and verified*. An endpoint counts as done only when its trace shows up in Grafana with the right span name and its DB/outbound child spans underneath. When you add a new endpoint later, add a row here.

---

## How it works

- One `otelhttp` middleware on the chi router traces every request. We don't edit individual handlers.
- The span is named after the chi **route pattern** (`PATCH /api/transactions/{id}`), not the raw URL, so IDs don't turn into thousands of separate span names.
- `otelpgx` on the pgx pool turns every SQL query into a child span.
- `otelhttp.NewTransport` on outgoing HTTP clients (OpenRouter, Goauth proxy) adds child spans and propagates the trace context.
- If `OTEL_EXPORTER_OTLP_ENDPOINT` isn't set, telemetry does nothing.

### Privacy rules (must hold for every endpoint)

- [x] Never record request or response bodies.
- [x] Never record the `Authorization` header, cookies or SMS device tokens.
- [x] `/api/sms/*`: no SMS text, sender or payload in attributes (SMS content is private).
- [x] Record SQL query names only, without the arguments (amounts and notes are private).
- [x] User ID (UUID) is the only user attribute. No email or display name.

### Recorded per request

- `http.request.method`, `http.route`, `http.response.status_code`, duration
- `user.id` (set in `ensureUser`)
- Span status `Error` plus the error message on 5xx
- Metrics: request count, latency histogram (p50/p95/p99), error rate per route

---

## Part A: Setup steps

### A1. Dependencies
- [x] `go get go.opentelemetry.io/otel go.opentelemetry.io/otel/sdk go.opentelemetry.io/otel/sdk/metric`
- [x] `go get go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetrichttp`
- [x] `go get go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp`
- [x] `go get github.com/exaring/otelpgx`
- [x] `go mod tidy`; build passes

### A2. Telemetry package: `backend/internal/telemetry/otel.go`
- [x] `Setup(ctx) (shutdown func(context.Context) error, err error)`
- [x] Returns a no-op shutdown function when `OTEL_EXPORTER_OTLP_ENDPOINT` is empty
- [x] Resource: `service.name` (from `OTEL_SERVICE_NAME`, default `pennywise-api`) and `service.version`
- [x] Tracer provider with the OTLP HTTP exporter and a batch span processor
- [x] Meter provider with the OTLP HTTP exporter and a periodic reader
- [x] Set the global W3C `traceparent` propagator

### A3. Server startup: `backend/cmd/server/main.go`
- [x] Call `telemetry.Setup` after `config.Load()`
- [x] On shutdown, call `shutdown(ctx)` with a 5s timeout to flush the last batch, after `httpServer.Shutdown`

### A4. HTTP middleware: `backend/internal/api/server.go`
- [x] Add the `otelhttp` middleware right after `RequestID` (so `request.id` is available), before Logger. Code: `internal/api/otel.go`
- [x] After `next.ServeHTTP`, rename the span to `METHOD + chi.RouteContext(r).RoutePattern()` and set `http.route`
- [x] Skip tracing `/health` and the SPA catch-all `/*` (noise)
- [x] Mark the span as Error on 5xx responses (otelhttp does this by default)
- [x] Copy the chi `RequestID` onto the span as `request.id`, so logs and traces line up

### A5. User attribute
- [x] In `ensureUser`, call `trace.SpanFromContext(ctx).SetAttributes(attribute.String("user.id", ...))`

### A6. Database: `backend/internal/database/database.go`
- [x] In `Connect`, set `cfg.ConnConfig.Tracer = otelpgx.NewTracer(...)` with query arguments disabled
- [x] Check that sqlc query names (`-- name: GetUser`) show up as span names

### A7. Outgoing HTTP clients
- [x] `internal/transactionparser/openrouter.go`: wrap the HTTP client transport with `otelhttp.NewTransport`
- [x] `internal/smspipeline/openrouter.go`: same
- [x] `internal/auth/proxy.go`: wrap the reverse proxy transport (Goauth)
- [x] Check that no prompt or response body is recorded

### A8. Background work: `internal/smspipeline/worker.go` and SMS retention
- [x] One span per SMS job (`sms.process_job`) with job ID and outcome. No SMS content.
- [x] One span per retention sweep (`sms.retention_sweep`) with rows deleted
- [x] OpenRouter and DB calls inside the job show up as child spans

### A9. Config and local setup
- [x] Add `OTEL_SERVICE_NAME`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS` to `backend/.env.example` and `.env.example`
- [x] Optional: a Jaeger service in `backend/docker-compose.yml` (`jaegertracing/all-in-one`, ports 16686 and 4318), opt-in via `--profile otel`. Jaeger accepts traces only, so a metrics export 404 in local logs is expected.
- [x] Add an "Observability" section to `backend/README.md`

### A10. Coverage guard (for future endpoints)
- [x] Test `internal/api/otel_test.go`: `chi.Walk` over `Router()`, call each route with an in-memory span recorder, and assert a span named `METHOD pattern` exists. New routes get covered automatically, and the test fails if the naming breaks.

### A11. Grafana Cloud
- [x] Create the stack and the OTLP connection (endpoint, instance ID, token). Local `backend/.env` configured; export accepted with no errors on 2026-12-03
- [ ] Set `OTEL_EXPORTER_OTLP_HEADERS=Authorization=Basic <base64(instanceID:token)>` in production env
- [ ] Traces visible in Tempo; metrics visible in Prometheus (`http_server_request_duration_seconds`)
- [ ] Optional: a dashboard showing rate, errors and duration per route

### A12. Done
- [x] `go test ./...` passes (233 tests)
- [x] All endpoint rows below ticked
- [x] Run `graphify update .`
- [ ] PR opened

---

## Part B: Endpoint checklist (104 routes, plus the SPA catch-all, which is excluded from tracing)

Columns: **Span** means a named trace appears. **DB** means query child spans appear. **Out** means an outgoing-call span appears (only where the endpoint makes one; `n/a` otherwise).

### Public / unauthenticated

| Done | Method | Route | Out | Notes |
|---|---|---|---|---|
| [x] | GET | `/health` | n/a | Excluded from tracing on purpose; confirm it's skipped |
| [x] | * | `/api/auth/*` | Goauth | Proxy; no token/cookie attributes |

### SMS device (opaque device tokens)

| Done | Method | Route | Notes |
|---|---|---|---|
| [x] | GET | `/api/sms/device/session` | No token attributes |
| [x] | PUT | `/api/sms/device/consent` | |
| [x] | GET | `/api/sms/device/senders` | |
| [x] | POST | `/api/sms/device/uploads` | No SMS payload attributes |

### User & profile

| Done | Method | Route |
|---|---|---|
| [x] | GET | `/api/me` |
| [x] | GET | `/api/profile` |
| [x] | PUT | `/api/profile` |

### SMS review

| Done | Method | Route |
|---|---|---|
| [x] | GET | `/api/sms/drafts` |
| [x] | PUT | `/api/sms/drafts/{id}` |
| [x] | POST | `/api/sms/drafts/{id}/ignore` |
| [x] | GET | `/api/sms/jobs` |
| [x] | POST | `/api/sms/jobs/{id}/retry` |
| [x] | GET | `/api/sms/devices` |
| [x] | POST | `/api/sms/devices` |
| [x] | DELETE | `/api/sms/devices/{id}` |

### Settings & templates

| Done | Method | Route |
|---|---|---|
| [x] | GET | `/api/settings` |
| [x] | PUT | `/api/settings/preferences` |
| [x] | PUT | `/api/settings/credit-billing-cycle` |
| [x] | PUT | `/api/settings/credit-spending-threshold` |
| [x] | GET | `/api/templates` |
| [x] | PUT | `/api/templates/{section}` |

### Transactions

| Done | Method | Route | Out | Notes |
|---|---|---|---|---|
| [x] | GET | `/api/transactions` | n/a | |
| [x] | GET | `/api/transactions/search` | n/a | Don't record the search text |
| [x] | GET | `/api/transactions/export` | n/a | |
| [x] | POST | `/api/transactions/import` | n/a | Optional: `import.rows` count |
| [x] | POST | `/api/transactions/parse` | OpenRouter | No prompt/response body |
| [x] | POST | `/api/transactions` | n/a | |
| [x] | PATCH | `/api/transactions/{id}` | n/a | |
| [x] | DELETE | `/api/transactions/{id}` | n/a | |
| [x] | GET | `/api/transaction-names/suggestions` | n/a | |
| [x] | POST | `/api/transactions/{id}/convert-to-reserves` | n/a | |

### Suggestions, insights & dashboard

| Done | Method | Route |
|---|---|---|
| [x] | GET | `/api/sections/{section}/open-credits` |
| [x] | GET | `/api/daily-suggestions` |
| [x] | GET | `/api/income-suggestions` |
| [x] | GET | `/api/insights` |
| [x] | GET | `/api/dashboard/monthly` |
| [x] | GET | `/api/dashboard/group-spend` |
| [x] | GET | `/api/dashboard/group-spend/history` |
| [x] | GET | `/api/dashboard/credit-usage` |
| [x] | GET | `/api/dashboard/credit-transactions` |

### Budgets

| Done | Method | Route |
|---|---|---|
| [x] | GET | `/api/budgets` |
| [x] | GET | `/api/budgets/{month}` |
| [x] | PUT | `/api/budgets/{month}` |

### Categories, groups & mappings

| Done | Method | Route |
|---|---|---|
| [x] | GET | `/api/categories/unmapped` |
| [x] | GET | `/api/categories/texts` |
| [x] | GET | `/api/category-groups` |
| [x] | GET | `/api/category-groups/{id}/transactions` |
| [x] | POST | `/api/category-groups` |
| [x] | PATCH | `/api/category-groups/{id}` |
| [x] | DELETE | `/api/category-groups/{id}` |
| [x] | GET | `/api/category-mappings` |
| [x] | POST | `/api/category-mappings` |
| [x] | DELETE | `/api/category-mappings/{id}` |

### Events

| Done | Method | Route |
|---|---|---|
| [x] | GET | `/api/events` |
| [x] | POST | `/api/events` |
| [x] | GET | `/api/events/suggestions` |
| [x] | GET | `/api/events/{id}` |
| [x] | PUT | `/api/events/{id}` |
| [x] | DELETE | `/api/events/{id}` |
| [x] | POST | `/api/events/{id}/duplicate` |
| [x] | POST | `/api/events/{id}/convert-transaction` |

### Reserves

| Done | Method | Route |
|---|---|---|
| [x] | GET | `/api/reserves` |
| [x] | POST | `/api/reserves` |
| [x] | PATCH | `/api/reserves/{id}` |
| [x] | POST | `/api/reserves/{id}/archive` |
| [x] | DELETE | `/api/reserves/{id}` |
| [x] | GET | `/api/reserve-operations` |
| [x] | POST | `/api/reserve-operations/deposits` |
| [x] | POST | `/api/reserve-operations/spending` |
| [x] | POST | `/api/reserve-operations/income-transfers` |
| [x] | POST | `/api/reserve-operations/funded-expenses` |
| [x] | POST | `/api/reserve-operations/transfers` |
| [x] | PATCH | `/api/reserve-operations/{id}` |
| [x] | POST | `/api/reserve-operations/{id}/convert-to-income` |
| [x] | DELETE | `/api/reserve-operations/{id}` |
| [x] | DELETE | `/api/reserve-transfers/{id}` |
| [x] | GET | `/api/income-activity` |

### Lents & repayments

| Done | Method | Route |
|---|---|---|
| [x] | GET | `/api/lents` |
| [x] | POST | `/api/lents` |
| [x] | GET | `/api/lents/export` |
| [x] | POST | `/api/lents/import` |
| [x] | GET | `/api/lents/{id}` |
| [x] | PATCH | `/api/lents/{id}` |
| [x] | DELETE | `/api/lents/{id}` |
| [x] | GET | `/api/lents/{id}/repayments` |
| [x] | POST | `/api/lents/{id}/repayments` |
| [x] | PATCH | `/api/lents/{id}/repayments/{rid}` |
| [x] | DELETE | `/api/lents/{id}/repayments/{rid}` |

### Chits & installments

| Done | Method | Route |
|---|---|---|
| [x] | GET | `/api/chits` |
| [x] | POST | `/api/chits` |
| [x] | GET | `/api/chits/export` |
| [x] | POST | `/api/chits/import` |
| [x] | GET | `/api/chits/{id}` |
| [x] | PATCH | `/api/chits/{id}` |
| [x] | DELETE | `/api/chits/{id}` |
| [x] | POST | `/api/chits/{id}/installments` |
| [x] | PATCH | `/api/chits/{id}/installments/{installmentId}` |
| [x] | DELETE | `/api/chits/{id}/installments/{installmentId}` |

### Admin

| Done | Method | Route | Notes |
|---|---|---|---|
| [x] | GET | `/api/admin/users` | Added on main (#39); covered by `TestEveryRouteIsTraced` |

### Months

| Done | Method | Route |
|---|---|---|
| [x] | GET | `/api/months/{month}` |
| [x] | PUT | `/api/months/{month}/closed` |
| [x] | POST | `/api/months/{month}/open` |

### Background (non-HTTP)

| Done | Span | Source | Out |
|---|---|---|---|
| [x] | `sms.process_job` | `smspipeline/worker.go` | OpenRouter (verify + extract) |
| [x] | `sms.retention_sweep` | `api/sms_retention.go` | n/a |

---

## Out of scope (add later)

- Custom business metrics (e.g. transactions created per day): add once you know which numbers you want to watch.
- Logs through OpenTelemetry: add when moving off the `log` package to `slog`.
- Frontend (browser) tracing: add if slow pages need tracing from browser to backend.
