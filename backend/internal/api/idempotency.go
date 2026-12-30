package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"net/http"

	"github.com/google/uuid"

	"github.com/ledger/backend/internal/db"
)

const idempotencyHeader = "Idempotency-Key"

// claimIdempotencyKey claims the request's Idempotency-Key inside the caller's
// transaction. When it returns ok=false the response has been written (a replay,
// a conflict or an error) and the caller must return, rolling the claim back.
// A request without the header returns uuid.Nil and runs unprotected.
//
// Call it before taking any other lock: a concurrent duplicate waits here until
// the first request commits or rolls back.
func claimIdempotencyKey(w http.ResponseWriter, r *http.Request, qtx *db.Queries, input any) (key uuid.UUID, ok bool) {
	raw := r.Header.Get(idempotencyHeader)
	if raw == "" {
		return uuid.Nil, true
	}
	key, err := uuid.Parse(raw)
	if err != nil || key == uuid.Nil {
		writeErr(w, http.StatusBadRequest, "Idempotency-Key must be a valid UUID")
		return uuid.Nil, false
	}
	payload, err := json.Marshal(input)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "could not check idempotency key")
		return uuid.Nil, false
	}
	// The path is hashed too, so a key cannot be replayed on another endpoint.
	hash := sha256.Sum256(append([]byte(r.URL.Path+"\n"), payload...))

	claimed, err := qtx.ClaimIdempotencyKey(r.Context(), db.ClaimIdempotencyKeyParams{UserID: userID(r), Key: key, RequestHash: hash[:]})
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "could not check idempotency key")
		return uuid.Nil, false
	}
	if claimed == 1 {
		return key, true
	}

	stored, err := qtx.GetIdempotentResponse(r.Context(), db.GetIdempotentResponseParams{UserID: userID(r), Key: key})
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "could not check idempotency key")
		return uuid.Nil, false
	}
	if !bytes.Equal(stored.RequestHash, hash[:]) {
		writeErr(w, http.StatusConflict, "this entry was already saved with different details; refresh and check it before saving again")
		return uuid.Nil, false
	}
	writeJSON(w, http.StatusCreated, json.RawMessage(stored.Response))
	return uuid.Nil, false
}

// saveIdempotentResponse stores the 201 body for replays. Call it just before
// committing. It does nothing when the request carried no key.
func saveIdempotentResponse(ctx context.Context, qtx *db.Queries, userID, key uuid.UUID, response any) error {
	if key == uuid.Nil {
		return nil
	}
	body, err := json.Marshal(response)
	if err != nil {
		return err
	}
	return qtx.SaveIdempotentResponse(ctx, db.SaveIdempotentResponseParams{UserID: userID, Key: key, Response: body})
}
