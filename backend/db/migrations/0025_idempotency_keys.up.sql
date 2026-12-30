-- One row per client-generated Idempotency-Key. Claimed in the same database
-- transaction as the ledger write, so the key, the rows and the saved response
-- commit or roll back together. Expired rows are removed by the retention loop.
CREATE TABLE idempotency_keys (
    user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key          UUID NOT NULL,
    request_hash BYTEA NOT NULL,
    response     JSON, -- NULL only inside the claiming transaction
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, key)
);
