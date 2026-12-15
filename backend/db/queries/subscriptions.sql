-- name: ListSubscriptions :many
SELECT sqlc.embed(s), (p.billing_month IS NOT NULL)::boolean AS billed_this_month
FROM subscriptions s
LEFT JOIN subscription_postings p ON p.subscription_id = s.id AND p.billing_month = $2
WHERE s.user_id = $1 AND s.stopped_at IS NULL
ORDER BY s.next_due, lower(s.name);

-- name: HasSubscriptionPosting :one
SELECT EXISTS (SELECT 1 FROM subscription_postings WHERE subscription_id = $1 AND billing_month = $2);

-- name: ListDueSubscriptions :many
SELECT id, user_id FROM subscriptions WHERE stopped_at IS NULL AND next_due <= $1
ORDER BY next_due;

-- name: LockSubscription :one
SELECT * FROM subscriptions
WHERE id = $1 AND user_id = $2 AND stopped_at IS NULL FOR UPDATE;

-- name: CreateSubscription :one
INSERT INTO subscriptions (user_id, name, amount, kind, due_day, next_due, frequency)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING *;

-- name: UpdateSubscription :one
UPDATE subscriptions SET name = $3, amount = $4, kind = $5, due_day = $6, next_due = $7, frequency = $8
WHERE id = $1 AND user_id = $2 AND stopped_at IS NULL RETURNING *;

-- name: StopSubscription :exec
UPDATE subscriptions SET stopped_at = now() WHERE id = $1 AND user_id = $2;

-- name: AdvanceSubscription :exec
UPDATE subscriptions SET next_due = $3 WHERE id = $1 AND user_id = $2;

-- name: InsertSubscriptionPosting :exec
INSERT INTO subscription_postings (subscription_id, billing_month, transaction_id)
-- If a stopped schedule owns this charge, still remember the billed month
-- on the replacement so that subsequent frequency edits cannot post it again.
VALUES ($1, $2, CASE WHEN EXISTS (
    SELECT 1 FROM subscription_postings WHERE transaction_id = sqlc.arg(transaction_id)::uuid
) THEN NULL ELSE sqlc.arg(transaction_id)::uuid END);

-- name: FindSubscriptionExpense :one
-- Prefer a matching charge already recorded by hand, then an old blank template.
SELECT t.* FROM transactions t
WHERE t.user_id = $1 AND t.section = 'flexible'
  AND t.txn_date >= sqlc.arg(month_start) AND t.txn_date < sqlc.arg(month_end)
  AND lower(btrim(t.category)) = lower(sqlc.arg(name)::text)
  AND ((t.amount = $2 AND t.kind = $3)
       OR (t.amount = 0 AND t.kind = 'cash' AND t.txn_date = sqlc.arg(month_start)
           AND EXISTS (SELECT FROM templates l WHERE l.user_id = t.user_id
                       AND l.section = 'flexible' AND l.label = t.category)))
ORDER BY t.amount DESC, t.txn_date, t.id LIMIT 1 FOR UPDATE;
