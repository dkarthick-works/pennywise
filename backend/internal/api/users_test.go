package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/ledger/backend/internal/config"
)

// Logging in through the Goauth proxy provisions the user, settings and
// General Reserve; afterwards authenticated requests work without any
// per-request provisioning.
func TestLoginProvisionsUser(t *testing.T) {
	rawURL := os.Getenv("PENNYWISE_TEST_DATABASE_URL")
	if rawURL == "" {
		t.Skip("set PENNYWISE_TEST_DATABASE_URL to run login provisioning test")
	}
	ctx := context.Background()
	migrateTestDB(t, rawURL)
	pool, err := pgxpool.New(ctx, rawURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if _, err := pool.Exec(ctx, "TRUNCATE users CASCADE"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), "TRUNCATE users CASCADE") })

	userID := uuid.New()
	token := signedTestToken(t, userID)
	goauth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"access_token":"` + token + `"}`))
	}))
	defer goauth.Close()

	srv, err := NewServer(config.Config{
		JWTSecret: categoryAPITestSecret, JWTUserClaim: "sub", JWTEmailClaim: "email",
		GoauthBaseURL: goauth.URL,
	}, pool)
	if err != nil {
		t.Fatal(err)
	}
	router := srv.Router()

	// Before login, an authenticated request no longer creates the user.
	me := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	router.ServeHTTP(me, req)
	if me.Code != http.StatusInternalServerError {
		t.Fatalf("/api/me before login = %d, want 500 (user not provisioned)", me.Code)
	}

	for i := 0; i < 2; i++ { // second login must be a harmless no-op
		login := httptest.NewRecorder()
		router.ServeHTTP(login, httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader("{}")))
		if login.Code != http.StatusOK {
			t.Fatalf("login %d = %d %s", i, login.Code, login.Body.String())
		}
	}

	var users, settings, reserves int
	if err := pool.QueryRow(ctx, `SELECT
		(SELECT count(*) FROM users WHERE id = $1),
		(SELECT count(*) FROM user_settings WHERE user_id = $1),
		(SELECT count(*) FROM reserves WHERE user_id = $1 AND is_general)`, userID).Scan(&users, &settings, &reserves); err != nil {
		t.Fatal(err)
	}
	if users != 1 || settings != 1 || reserves != 1 {
		t.Fatalf("rows after login: users=%d settings=%d reserves=%d, want 1 each", users, settings, reserves)
	}

	me = httptest.NewRecorder()
	router.ServeHTTP(me, req)
	if me.Code != http.StatusOK {
		t.Fatalf("/api/me after login = %d %s", me.Code, me.Body.String())
	}
}
