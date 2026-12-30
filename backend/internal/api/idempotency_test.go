package api

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/ledger/backend/internal/auth"
)

func keyedRequest(srv http.Handler, token, key, path string, body any) *httptest.ResponseRecorder {
	payload, _ := json.Marshal(body)
	req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(payload))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	if key != "" {
		req.Header.Set(idempotencyHeader, key)
	}
	rr := httptest.NewRecorder()
	srv.ServeHTTP(rr, req)
	return rr
}

func wantCount(t *testing.T, pool *pgxpool.Pool, want int, query string, args ...any) {
	t.Helper()
	var got int
	if err := pool.QueryRow(context.Background(), query, args...).Scan(&got); err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Fatalf("count = %d, want %d: %s", got, want, query)
	}
}

func wantStatus(t *testing.T, rr *httptest.ResponseRecorder, want int) {
	t.Helper()
	if rr.Code != want {
		t.Fatalf("status = %d, want %d: %s", rr.Code, want, rr.Body)
	}
}

func wantReplay(t *testing.T, first, second *httptest.ResponseRecorder) {
	t.Helper()
	wantStatus(t, second, http.StatusCreated)
	if first.Body.String() != second.Body.String() {
		t.Fatalf("replay body differs:\n%s\n%s", first.Body, second.Body)
	}
}

const (
	countTxns = `SELECT count(*) FROM transactions WHERE user_id = $1`
	countKeys = `SELECT count(*) FROM idempotency_keys WHERE user_id = $1`
)

func coffee() map[string]any {
	return map[string]any{"section": "daily", "category": "Coffee", "amount": 120.50, "date": "2026-09-10", "kind": "cash"}
}

func TestIdempotentCreate(t *testing.T) {
	srv, pool, token, uid := setupCategoryAPITest(t)
	h := srv.Router()
	key := uuid.NewString()

	first := keyedRequest(h, token, key, "/api/transactions", coffee())
	wantStatus(t, first, http.StatusCreated)
	wantCount(t, pool, 1, countTxns, uid)
	wantCount(t, pool, 1, countKeys, uid)

	wantReplay(t, first, keyedRequest(h, token, key, "/api/transactions", coffee()))
	wantCount(t, pool, 1, countTxns, uid)

	changed := coffee()
	changed["amount"] = 150
	wantStatus(t, keyedRequest(h, token, key, "/api/transactions", changed), http.StatusConflict)
	// The same key on another endpoint is also a mismatch.
	rows := map[string]any{"rows": []any{coffee()}}
	wantStatus(t, keyedRequest(h, token, key, "/api/transactions/import", rows), http.StatusConflict)
	wantCount(t, pool, 1, countTxns, uid)

	// A genuine second purchase has its own key.
	wantStatus(t, keyedRequest(h, token, uuid.NewString(), "/api/transactions", coffee()), http.StatusCreated)
	wantCount(t, pool, 2, countTxns, uid)
}

func TestIdempotencyHeaderOptionalButValidated(t *testing.T) {
	srv, pool, token, uid := setupCategoryAPITest(t)
	h := srv.Router()
	wantStatus(t, keyedRequest(h, token, "", "/api/transactions", coffee()), http.StatusCreated)
	wantStatus(t, keyedRequest(h, token, "", "/api/transactions", coffee()), http.StatusCreated)
	for _, bad := range []string{"not-a-uuid", uuid.Nil.String()} {
		wantStatus(t, keyedRequest(h, token, bad, "/api/transactions", coffee()), http.StatusBadRequest)
	}
	wantCount(t, pool, 2, countTxns, uid)
	wantCount(t, pool, 0, countKeys, uid)
}

func TestIdempotentCreateConcurrent(t *testing.T) {
	srv, pool, token, uid := setupCategoryAPITest(t)
	h := srv.Router()
	key := uuid.NewString()

	const n = 100
	results := make([]*httptest.ResponseRecorder, n)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := range n {
		wg.Go(func() {
			<-start
			results[i] = keyedRequest(h, token, key, "/api/transactions", coffee())
		})
	}
	close(start)
	wg.Wait()
	for _, rr := range results {
		wantReplay(t, results[0], rr)
	}
	wantCount(t, pool, 1, countTxns, uid)
	// The suggestion trigger is the only downstream side effect.
	wantCount(t, pool, 1, `SELECT use_count::int FROM transaction_name_suggestions WHERE user_id = $1`, uid)
}

func TestIdempotencyKeyIsPerUser(t *testing.T) {
	srv, pool, token, uid := setupCategoryAPITest(t)
	h := srv.Router()
	other := uuid.New()
	if err := srv.provisionUser(context.Background(), auth.Identity{UserID: other, Email: "other@example.com"}); err != nil {
		t.Fatal(err)
	}
	key := uuid.NewString()
	a := keyedRequest(h, token, key, "/api/transactions", coffee())
	b := keyedRequest(h, signedTestToken(t, other), key, "/api/transactions", coffee())
	wantStatus(t, a, http.StatusCreated)
	wantStatus(t, b, http.StatusCreated)
	if a.Body.String() == b.Body.String() {
		t.Fatal("second user received the first user's transaction")
	}
	wantCount(t, pool, 1, countTxns, uid)
	wantCount(t, pool, 1, countTxns, other)
}

func TestIdempotencyRollbackReleasesKey(t *testing.T) {
	srv, pool, token, uid := setupCategoryAPITest(t)
	h := srv.Router()
	ctx := context.Background()
	const drop = `DROP TRIGGER IF EXISTS idem_fail ON transactions; DROP FUNCTION IF EXISTS idem_fail()`
	if _, err := pool.Exec(ctx, `CREATE FUNCTION idem_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced'; END $$;
		CREATE TRIGGER idem_fail AFTER INSERT ON transactions FOR EACH ROW EXECUTE FUNCTION idem_fail()`); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(ctx, drop) })

	key := uuid.NewString()
	wantStatus(t, keyedRequest(h, token, key, "/api/transactions", coffee()), http.StatusInternalServerError)
	wantCount(t, pool, 0, countTxns, uid)
	wantCount(t, pool, 0, countKeys, uid)

	if _, err := pool.Exec(ctx, drop); err != nil {
		t.Fatal(err)
	}
	wantStatus(t, keyedRequest(h, token, key, "/api/transactions", coffee()), http.StatusCreated)
	wantCount(t, pool, 1, countTxns, uid)
}

func TestIdempotentRetryAfterLostResponse(t *testing.T) {
	srv, pool, token, uid := setupCategoryAPITest(t)
	h := srv.Router()
	// Commits, then drops the connection without sending a response.
	lossy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h.ServeHTTP(httptest.NewRecorder(), r)
		panic(http.ErrAbortHandler)
	}))
	defer lossy.Close()

	key := uuid.NewString()
	payload, _ := json.Marshal(coffee())
	req, _ := http.NewRequest(http.MethodPost, lossy.URL+"/api/transactions", bytes.NewReader(payload))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set(idempotencyHeader, key)
	if resp, err := http.DefaultClient.Do(req); err == nil {
		resp.Body.Close()
		t.Fatal("expected the connection to drop")
	}
	wantCount(t, pool, 1, countTxns, uid)

	rr := keyedRequest(h, token, key, "/api/transactions", coffee())
	wantStatus(t, rr, http.StatusCreated)
	var dto TransactionDTO
	if err := json.Unmarshal(rr.Body.Bytes(), &dto); err != nil {
		t.Fatal(err)
	}
	wantCount(t, pool, 1, `SELECT count(*) FROM transactions WHERE id = $1`, dto.ID)
	wantCount(t, pool, 1, countTxns, uid)
}

func TestIdempotentRetryAfterEditAndDelete(t *testing.T) {
	srv, pool, token, uid := setupCategoryAPITest(t)
	h := srv.Router()
	key := uuid.NewString()
	first := keyedRequest(h, token, key, "/api/transactions", coffee())
	wantStatus(t, first, http.StatusCreated)
	var dto TransactionDTO
	if err := json.Unmarshal(first.Body.Bytes(), &dto); err != nil {
		t.Fatal(err)
	}
	path := "/api/transactions/" + dto.ID
	if rr := apiRequest(t, srv, token, http.MethodPatch, path, map[string]any{"amount": 99}); rr.Code != http.StatusOK {
		t.Fatalf("patch %d %s", rr.Code, rr.Body)
	}
	wantReplay(t, first, keyedRequest(h, token, key, "/api/transactions", coffee()))
	wantStatus(t, apiRequest(t, srv, token, http.MethodDelete, path, nil), http.StatusNoContent)
	wantReplay(t, first, keyedRequest(h, token, key, "/api/transactions", coffee()))
	wantCount(t, pool, 0, countTxns, uid)
}

func TestIdempotentImport(t *testing.T) {
	srv, pool, token, uid := setupCategoryAPITest(t)
	h := srv.Router()
	key := uuid.NewString()
	body := map[string]any{"rows": []any{coffee(), coffee()}}
	first := keyedRequest(h, token, key, "/api/transactions/import", body)
	wantStatus(t, first, http.StatusCreated)
	wantReplay(t, first, keyedRequest(h, token, key, "/api/transactions/import", body))
	wantCount(t, pool, 2, countTxns, uid)
}

func TestIdempotentReserveOperations(t *testing.T) {
	for path, wantTxns := range map[string]int{
		"/api/reserve-operations/income-transfers": 1,
		"/api/reserve-operations/funded-expenses":  2,
	} {
		t.Run(path, func(t *testing.T) {
			srv, pool, token, uid := setupCategoryAPITest(t)
			h := srv.Router()
			reserve := createTestReserve(t, srv, token, "Trip")
			wantStatus(t, apiRequest(t, srv, token, http.MethodPost, "/api/reserve-operations/deposits", map[string]any{
				"description": "Funding", "date": "2026-09-01",
				"allocations": []map[string]any{{"reserve_id": reserve.ID, "amount": 1000}},
			}), http.StatusCreated)
			body := map[string]any{"reserve_id": reserve.ID, "amount": 700, "date": "2026-09-18", "note": ""}
			if wantTxns == 2 {
				body["section"], body["category"] = "daily", "Hotel"
			} else {
				body["description"] = "Move"
			}
			key := uuid.NewString()
			first := keyedRequest(h, token, key, path, body)
			wantStatus(t, first, http.StatusCreated)
			// The balance no longer covers a second withdrawal, so only a replay can succeed.
			wantReplay(t, first, keyedRequest(h, token, key, path, body))
			wantCount(t, pool, wantTxns, countTxns, uid)
			wantCount(t, pool, 1, `SELECT count(*) FROM reserve_entries WHERE reserve_id = $1 AND direction = 'withdrawal'`, reserve.ID)
		})
	}
}

func TestIdempotentSMSApproval(t *testing.T) {
	srv, pool, token, uid := setupCategoryAPITest(t)
	h := srv.Router()
	id, _, _, input := reviewFixture(t, srv, pool, token)
	first := keyedRequest(h, token, id.String(), "/api/transactions", input)
	wantStatus(t, first, http.StatusCreated)
	wantReplay(t, first, keyedRequest(h, token, id.String(), "/api/transactions", input))
	wantCount(t, pool, 1, countTxns, uid)
}

func TestRetentionDeletesOnlyExpiredIdempotencyKeys(t *testing.T) {
	srv, pool, token, uid := setupCategoryAPITest(t)
	h := srv.Router()
	old, fresh := uuid.NewString(), uuid.NewString()
	for _, key := range []string{old, fresh} {
		wantStatus(t, keyedRequest(h, token, key, "/api/transactions", coffee()), http.StatusCreated)
	}
	ctx, cancel := context.WithCancel(context.Background())
	if _, err := pool.Exec(ctx, `UPDATE idempotency_keys SET created_at = now() - interval '8 days' WHERE key = $1`, old); err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() { srv.RunSMSRetention(ctx); close(done) }()
	defer func() { cancel(); <-done }()
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(20 * time.Millisecond) {
		var n int
		if err := pool.QueryRow(ctx, countKeys, uid).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n == 1 {
			break
		}
	}
	wantCount(t, pool, 1, countKeys+` AND key = $2`, uid, fresh)
	wantCount(t, pool, 1, countKeys, uid)
	wantCount(t, pool, 2, countTxns, uid)
}

func TestConcurrentMonthOpenSeedsOnce(t *testing.T) {
	srv, pool, token, uid := setupCategoryAPITest(t)
	h := srv.Router()
	if _, err := pool.Exec(context.Background(), `DELETE FROM templates WHERE user_id = $1`, uid); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(context.Background(), `INSERT INTO templates (user_id, section, label, position) VALUES ($1, 'essential', 'Rent', 0)`, uid); err != nil {
		t.Fatal(err)
	}
	start := make(chan struct{})
	var wg sync.WaitGroup
	codes := make([]int, 20)
	for i := range codes {
		wg.Go(func() {
			<-start
			codes[i] = keyedRequest(h, token, "", "/api/months/2026-09/open", nil).Code
		})
	}
	close(start)
	wg.Wait()
	for _, code := range codes {
		if code != http.StatusOK {
			t.Fatalf("codes = %v", codes)
		}
	}
	wantCount(t, pool, 1, countTxns, uid)
}
