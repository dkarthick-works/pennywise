package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"

	"github.com/jackc/pgx/v5"
	"github.com/ledger/backend/internal/auth"
	"github.com/ledger/backend/internal/db"
)

// provisionFromToken runs on every successful login and token refresh (see
// auth.Proxy): it mirrors the Goauth subject into our DB and creates the
// default settings and General Reserve if missing. Authenticated API requests
// rely on these rows existing and do not re-check them.
func (s *Server) provisionFromToken(ctx context.Context, accessToken string) error {
	id, err := s.verifier.Parse(accessToken)
	if err != nil {
		return fmt.Errorf("provision: parse issued token: %w", err)
	}
	if err := s.provisionUser(ctx, id); err != nil {
		return fmt.Errorf("provision user %s: %w", id.UserID, err)
	}
	return nil
}

func (s *Server) provisionUser(ctx context.Context, id auth.Identity) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	qtx := s.q.WithTx(tx)

	if _, err := qtx.UpsertUser(ctx, db.UpsertUserParams{ID: id.UserID, Email: id.Email}); err != nil {
		return err
	}

	// EnsureSettings inserts the user's settings row on first sight.
	// No templates or transactions are created — users configure everything themselves.
	if _, err := qtx.EnsureSettings(ctx, id.UserID); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if err := qtx.EnsureGeneralReserve(ctx, id.UserID); err != nil {
		return err
	}

	return tx.Commit(ctx)
}

func profileDTO(u db.User) ProfileDTO {
	return ProfileDTO{UserID: u.ID.String(), Email: u.Email, DisplayName: u.DisplayName, IsAdmin: u.IsAdmin}
}

func (s *Server) handleGetProfile(w http.ResponseWriter, r *http.Request) {
	u, err := s.q.GetUser(r.Context(), userID(r))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "could not load profile")
		return
	}
	writeJSON(w, http.StatusOK, profileDTO(u))
}

func (s *Server) handleUpdateProfile(w http.ResponseWriter, r *http.Request) {
	var body struct {
		DisplayName string `json:"display_name"`
		Email       string `json:"email"`
	}
	if err := readJSON(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	u, err := s.q.UpdateUserProfile(r.Context(), db.UpdateUserProfileParams{
		ID: userID(r), DisplayName: body.DisplayName, Email: body.Email,
	})
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "could not update profile")
		return
	}
	writeJSON(w, http.StatusOK, profileDTO(u))
}
