package api

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/golang-jwt/jwt/v5"
	"github.com/golang-migrate/migrate/v4"
	_ "github.com/golang-migrate/migrate/v4/database/pgx/v5"
	"github.com/golang-migrate/migrate/v4/source/iofs"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	dbfs "github.com/ledger/backend/db"
	"github.com/ledger/backend/internal/auth"
	"github.com/ledger/backend/internal/config"
)

const categoryAPITestSecret = "category-api-test-secret"

func TestCategoryGroupWorkflow(t *testing.T) {
	srv, pool, token, userID := setupCategoryAPITest(t)
	defer pool.Close()

	ctx := context.Background()
	if _, err := pool.Exec(ctx, `
		INSERT INTO transactions (user_id, section, category, amount, txn_date, kind)
		VALUES
			($1, 'daily', 'Amazon', 10, '2026-06-01', 'cash'),
			($1, 'daily', 'Uber', 12, '2026-06-02', 'cash')
	`, userID); err != nil {
		t.Fatalf("insert transactions: %v", err)
	}

	shopping := createGroup(t, srv, token, "Shopping")
	subscriptions := createGroup(t, srv, token, "Subscriptions")

	if len(shopping.Mappings) != 0 {
		t.Fatalf("new group mappings length = %d, want 0", len(shopping.Mappings))
	}

	mapCategory(t, srv, token, "Amazon", shopping.ID, http.StatusCreated, "")
	mapCategory(t, srv, token, "Amazon", subscriptions.ID, http.StatusCreated, "")
	mapCategory(t, srv, token, "Amazon", subscriptions.ID, http.StatusConflict, "that category text is already in this group")

	mapCategoryWithGroupName(t, srv, token, "Uber", "Shopping", http.StatusConflict, "a group with that name already exists")

	texts := listCategoryTexts(t, srv, token, "ama", "")
	if len(texts) != 1 || texts[0] != "Amazon" {
		t.Fatalf("texts = %#v, want [Amazon]", texts)
	}

	texts = listCategoryTexts(t, srv, token, "ama", shopping.ID)
	if len(texts) != 0 {
		t.Fatalf("excluded texts = %#v, want empty", texts)
	}
}

func TestListCategoryGroups(t *testing.T) {
	tracer := &categoryQueryTracer{}
	srv, pool, token, ownerID := setupCategoryAPITestWithTracer(t, tracer)

	assertList := func(want []CategoryGroupDTO, wantQueries int32) {
		t.Helper()
		tracer.count.Store(0)
		rr := apiRequest(t, srv, token, http.MethodGet, "/api/category-groups", nil)
		assertCategoryAPIResponse(t, rr, http.StatusOK, "")
		var got []CategoryGroupDTO
		if err := json.Unmarshal(rr.Body.Bytes(), &got); err != nil {
			t.Fatalf("decode groups: %v", err)
		}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("groups = %s, want %+v", rr.Body.String(), want)
		}
		if gotQueries := tracer.count.Load(); gotQueries != wantQueries {
			t.Errorf("category list queries = %d, want %d", gotQueries, wantQueries)
		}
	}
	assertList([]CategoryGroupDTO{}, 1)

	shopping := createGroup(t, srv, token, "Shopping")
	bills := createGroup(t, srv, token, "Bills")
	empty := createGroup(t, srv, token, "Empty")
	otherID := uuid.New()
	ctx := context.Background()
	if err := srv.provisionUser(ctx, auth.Identity{UserID: otherID, Email: "other-category@example.com"}); err != nil {
		t.Fatalf("provision other user: %v", err)
	}
	other := createGroup(t, srv, signedTestToken(t, otherID), "Other")

	insertMapping := func(userID uuid.UUID, groupID, raw string) CategoryMappingBrief {
		t.Helper()
		var id uuid.UUID
		if err := pool.QueryRow(ctx, `
			INSERT INTO category_mappings (user_id, group_id, raw_category, normalized_category)
			VALUES ($1, $2, $3, lower($3)) RETURNING id
		`, userID, groupID, raw).Scan(&id); err != nil {
			t.Fatalf("insert mapping: %v", err)
		}
		return CategoryMappingBrief{ID: id.String(), RawCategory: raw}
	}
	zara := insertMapping(ownerID, shopping.ID, "Zara")
	amazon := insertMapping(ownerID, shopping.ID, "Amazon")
	internet := insertMapping(ownerID, bills.ID, "Internet")
	insertMapping(otherID, other.ID, "Private")
	shopping.Mappings = []CategoryMappingBrief{amazon, zara}
	bills.Mappings = []CategoryMappingBrief{internet}
	empty.Mappings = []CategoryMappingBrief{}
	assertList([]CategoryGroupDTO{bills, empty, shopping}, 2)
}

func TestCategoryGroupTransactions(t *testing.T) {
	tracer := &categoryQueryTracer{}
	srv, pool, token, ownerID := setupCategoryAPITestWithTracer(t, tracer)
	ctx := context.Background()
	otherID := uuid.New()
	if err := srv.provisionUser(ctx, auth.Identity{UserID: otherID, Email: "other-category@example.com"}); err != nil {
		t.Fatalf("provision other user: %v", err)
	}
	group := createGroup(t, srv, token, "Shopping")
	empty := createGroup(t, srv, token, "Empty")
	otherToken := signedTestToken(t, otherID)
	other := createGroup(t, srv, otherToken, "Other")
	if _, err := pool.Exec(ctx, `
		INSERT INTO transactions (user_id, section, category, amount, txn_date, kind, created_at)
		VALUES
			($1, 'daily', 'Online Shop', 0.10, '2026-06-01', 'cash', '2026-06-01T10:00:00Z'),
			($1, 'daily', ' ONLINE   SHOP ', 0.20, '2026-06-01', 'credit', '2026-06-01T11:00:00Z'),
			($1, 'daily', 'Online Shop', 3, '2026-06-30', 'cash', '2026-06-30T10:00:00Z'),
			($1, 'daily', 'Online Shop', 20, '2026-05-31', 'cash', now()),
			($1, 'daily', 'Online Shop', 30, '2026-07-01', 'cash', now()),
			($1, 'daily', 'Unmapped', 40, '2026-06-01', 'cash', now()),
			($2, 'daily', 'Online Shop', 50, '2026-06-01', 'cash', now())
	`, ownerID, otherID); err != nil {
		t.Fatalf("insert transactions: %v", err)
	}
	mapCategory(t, srv, token, "Online Shop", group.ID, http.StatusCreated, "")
	mapCategory(t, srv, otherToken, "Online Shop", other.ID, http.StatusCreated, "")

	request := func(groupID string, status int) *httptest.ResponseRecorder {
		t.Helper()
		tracer.count.Store(0)
		rr := apiRequest(t, srv, token, http.MethodGet, "/api/category-groups/"+groupID+"/transactions?month=2026-06", nil)
		if rr.Code != status {
			t.Fatalf("status = %d, want %d: %s", rr.Code, status, rr.Body.String())
		}
		if queries := tracer.count.Load(); queries != 1 {
			t.Errorf("category group transactions executed %d queries, want 1", queries)
		}
		return rr
	}
	decode := func(rr *httptest.ResponseRecorder) CategoryGroupTransactionsDTO {
		t.Helper()
		var got CategoryGroupTransactionsDTO
		if err := json.Unmarshal(rr.Body.Bytes(), &got); err != nil {
			t.Fatalf("decode transactions: %v", err)
		}
		return got
	}

	got := decode(request(group.ID, http.StatusOK))
	if got.GroupID != group.ID || got.GroupName != "Shopping" || got.Month != "2026-06" || got.Total != 3.30 {
		t.Errorf("unexpected response metadata: %+v", got)
	}
	var amounts []float64
	for _, txn := range got.Transactions {
		amounts = append(amounts, txn.Amount)
	}
	if !reflect.DeepEqual(amounts, []float64{3, 0.20, 0.10}) {
		t.Errorf("transaction amounts in response order = %v, want [3 0.20 0.10]", amounts)
	}

	got = decode(request(empty.ID, http.StatusOK))
	want := CategoryGroupTransactionsDTO{GroupID: empty.ID, GroupName: "Empty", Month: "2026-06", Transactions: []TransactionDTO{}}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("empty group response = %+v, want %+v", got, want)
	}
	request(other.ID, http.StatusNotFound)
	request(uuid.NewString(), http.StatusNotFound)
}

func TestDeleteCategoryMapping(t *testing.T) {
	tracer := &categoryQueryTracer{}
	srv, pool, token, ownerID := setupCategoryAPITestWithTracer(t, tracer)
	ctx := context.Background()
	otherID := uuid.New()
	if err := srv.provisionUser(ctx, auth.Identity{UserID: otherID, Email: "other-category@example.com"}); err != nil {
		t.Fatalf("provision other user: %v", err)
	}
	group := createGroup(t, srv, token, "Shopping")
	var mappingID uuid.UUID
	if err := pool.QueryRow(ctx, `
		INSERT INTO category_mappings (user_id, group_id, raw_category, normalized_category)
		VALUES ($1, $2, 'Amazon', 'amazon') RETURNING id
	`, ownerID, group.ID).Scan(&mappingID); err != nil {
		t.Fatalf("insert mapping: %v", err)
	}

	request := func(requestToken, id string, status int, message string, queries int32) {
		t.Helper()
		tracer.count.Store(0)
		rr := apiRequest(t, srv, requestToken, http.MethodDelete, "/api/category-mappings/"+id, nil)
		assertCategoryAPIResponse(t, rr, status, message)
		if status == http.StatusNoContent && rr.Body.Len() != 0 {
			t.Errorf("delete returned a body: %s", rr.Body.String())
		}
		if got := tracer.count.Load(); got != queries {
			t.Errorf("delete mapping executed %d queries, want %d", got, queries)
		}
	}
	request(token, "invalid", http.StatusBadRequest, "invalid id", 0)
	request(signedTestToken(t, otherID), mappingID.String(), http.StatusNotFound, "mapping not found", 1)
	request(token, mappingID.String(), http.StatusNoContent, "", 1)
	request(token, mappingID.String(), http.StatusNotFound, "mapping not found", 1)
}

type categoryQueryTracer struct {
	count atomic.Int32
}

func (t *categoryQueryTracer) TraceQueryStart(ctx context.Context, _ *pgx.Conn, _ pgx.TraceQueryStartData) context.Context {
	t.count.Add(1)
	return ctx
}

func (*categoryQueryTracer) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

func setupCategoryAPITest(t *testing.T) (*Server, *pgxpool.Pool, string, uuid.UUID) {
	t.Helper()
	return setupCategoryAPITestWithTracer(t, nil)
}

func setupCategoryAPITestWithTracer(t *testing.T, tracer pgx.QueryTracer) (*Server, *pgxpool.Pool, string, uuid.UUID) {
	t.Helper()

	rawURL := os.Getenv("PENNYWISE_TEST_DATABASE_URL")
	if rawURL == "" {
		t.Skip("set PENNYWISE_TEST_DATABASE_URL to run category API integration tests")
	}

	ctx := context.Background()
	migrateTestDB(t, rawURL)

	poolConfig, err := pgxpool.ParseConfig(rawURL)
	if err != nil {
		t.Fatalf("parse test db config: %v", err)
	}
	poolConfig.ConnConfig.Tracer = tracer
	pool, err := pgxpool.NewWithConfig(ctx, poolConfig)
	if err != nil {
		t.Fatalf("connect test db: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "TRUNCATE users CASCADE")
		pool.Close()
	})
	if _, err := pool.Exec(ctx, "TRUNCATE users CASCADE"); err != nil {
		pool.Close()
		t.Fatalf("clean test db: %v", err)
	}

	cfg := config.Config{
		JWTSecret:     categoryAPITestSecret,
		JWTUserClaim:  "sub",
		JWTEmailClaim: "email",
		GoauthBaseURL: "http://127.0.0.1:1",
		CORSOrigins:   []string{"http://localhost:5173"},
	}
	srv, err := NewServer(cfg, pool)
	if err != nil {
		pool.Close()
		t.Fatalf("new server: %v", err)
	}

	userID := uuid.New()
	if err := srv.provisionUser(ctx, auth.Identity{UserID: userID, Email: "category-test@example.com"}); err != nil {
		pool.Close()
		t.Fatalf("provision user: %v", err)
	}

	token := signedTestToken(t, userID)
	return srv, pool, token, userID
}

func migrateTestDB(t *testing.T, rawURL string) {
	t.Helper()

	src, err := iofs.New(dbfs.Migrations, "migrations")
	if err != nil {
		t.Fatalf("migration source: %v", err)
	}
	dsn := rawURL
	for _, p := range []string{"postgresql://", "postgres://"} {
		if rest, ok := strings.CutPrefix(dsn, p); ok {
			dsn = "pgx5://" + rest
			break
		}
	}
	m, err := migrate.NewWithSourceInstance("iofs", src, dsn)
	if err != nil {
		t.Fatalf("new migrate: %v", err)
	}
	defer m.Close()
	if err := m.Up(); err != nil && err != migrate.ErrNoChange {
		t.Fatalf("migrate up: %v", err)
	}
}

func signedTestToken(t *testing.T, userID uuid.UUID) string {
	t.Helper()

	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"sub":   userID.String(),
		"email": "category-test@example.com",
	}).SignedString([]byte(categoryAPITestSecret))
	if err != nil {
		t.Fatalf("sign token: %v", err)
	}
	return token
}

func createGroup(t *testing.T, srv *Server, token, name string) CategoryGroupDTO {
	t.Helper()

	rr := apiRequest(t, srv, token, http.MethodPost, "/api/category-groups", map[string]string{"name": name})
	if rr.Code != http.StatusCreated {
		t.Fatalf("create group status = %d body = %s", rr.Code, rr.Body.String())
	}
	var out CategoryGroupDTO
	if err := json.Unmarshal(rr.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode group: %v", err)
	}
	return out
}

func mapCategory(t *testing.T, srv *Server, token, rawCategory, groupID string, wantStatus int, wantErr string) {
	t.Helper()

	rr := apiRequest(t, srv, token, http.MethodPost, "/api/category-mappings", map[string]string{
		"raw_category": rawCategory,
		"group_id":     groupID,
	})
	assertCategoryAPIResponse(t, rr, wantStatus, wantErr)
}

func mapCategoryWithGroupName(t *testing.T, srv *Server, token, rawCategory, groupName string, wantStatus int, wantErr string) {
	t.Helper()

	rr := apiRequest(t, srv, token, http.MethodPost, "/api/category-mappings", map[string]string{
		"raw_category": rawCategory,
		"group_name":   groupName,
	})
	assertCategoryAPIResponse(t, rr, wantStatus, wantErr)
}

func listCategoryTexts(t *testing.T, srv *Server, token, q, excludeGroupID string) []string {
	t.Helper()

	path := "/api/categories/texts?q=" + q
	if excludeGroupID != "" {
		path += "&exclude_group_id=" + excludeGroupID
	}
	rr := apiRequest(t, srv, token, http.MethodGet, path, nil)
	if rr.Code != http.StatusOK {
		t.Fatalf("list texts status = %d body = %s", rr.Code, rr.Body.String())
	}
	var out []string
	if err := json.Unmarshal(rr.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode texts: %v", err)
	}
	return out
}

func assertCategoryAPIResponse(t *testing.T, rr *httptest.ResponseRecorder, wantStatus int, wantErr string) {
	t.Helper()

	if rr.Code != wantStatus {
		t.Fatalf("status = %d body = %s, want %d", rr.Code, rr.Body.String(), wantStatus)
	}
	if wantErr == "" {
		return
	}
	var body struct {
		Error string `json:"error"`
	}
	if err := json.Unmarshal(rr.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode error: %v", err)
	}
	if body.Error != wantErr {
		t.Fatalf("error = %q, want %q", body.Error, wantErr)
	}
}

func apiRequest(t *testing.T, srv *Server, token, method, path string, body any) *httptest.ResponseRecorder {
	t.Helper()

	var rbody *bytes.Reader
	if body == nil {
		rbody = bytes.NewReader(nil)
	} else {
		payload, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal body: %v", err)
		}
		rbody = bytes.NewReader(payload)
	}
	req := httptest.NewRequest(method, path, rbody)
	req.Header.Set("Authorization", "Bearer "+token)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	rr := httptest.NewRecorder()
	srv.Router().ServeHTTP(rr, req)
	return rr
}
