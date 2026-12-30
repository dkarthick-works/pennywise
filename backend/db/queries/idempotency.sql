-- name: ClaimIdempotencyKey :execrows
-- Waits for an in-flight request with the same key, then returns 0 if it
-- committed or claims the key if it rolled back.
INSERT INTO idempotency_keys (user_id, key, request_hash)
VALUES ($1, $2, $3)
ON CONFLICT (user_id, key) DO NOTHING;

-- name: GetIdempotentResponse :one
SELECT request_hash, response FROM idempotency_keys
WHERE user_id = $1 AND key = $2;

-- name: SaveIdempotentResponse :exec
UPDATE idempotency_keys SET response = $3
WHERE user_id = $1 AND key = $2;

-- name: DeleteExpiredIdempotencyKeys :execrows
DELETE FROM idempotency_keys WHERE created_at < now() - interval '7 days';
