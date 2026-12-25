-- name: ListTransactionsByMonth :many
SELECT sqlc.embed(t), COALESCE(p.subscription_id::text, '')::text AS subscription_id,
       COALESCE(i.event_id::text, '')::text AS event_id
FROM transactions t
LEFT JOIN subscription_postings p ON p.transaction_id = t.id
LEFT JOIN event_items i ON i.transaction_id = t.id
WHERE t.user_id = $1 AND to_char(t.txn_date, 'YYYY-MM') = sqlc.arg(month)::text
ORDER BY t.txn_date, t.created_at;

-- name: ListTransactionsByMonthRecent :many
-- Record open-month UI: newest activity first. Public month list stays chronological.
SELECT sqlc.embed(t), COALESCE(p.subscription_id::text, '')::text AS subscription_id,
       COALESCE(i.event_id::text, '')::text AS event_id
FROM transactions t
LEFT JOIN subscription_postings p ON p.transaction_id = t.id
LEFT JOIN event_items i ON i.transaction_id = t.id
WHERE t.user_id = $1 AND to_char(t.txn_date, 'YYYY-MM') = sqlc.arg(month)::text
ORDER BY t.updated_at DESC, t.txn_date DESC, t.id DESC;

-- name: ListTransactionsByMonthSection :many
SELECT * FROM transactions
WHERE user_id = $1
  AND to_char(txn_date, 'YYYY-MM') = sqlc.arg(month)::text
  AND section = $2
ORDER BY txn_date, created_at;

-- name: ListTransactionsByYear :many
SELECT sqlc.embed(t), COALESCE(p.subscription_id::text, '')::text AS subscription_id,
       COALESCE(i.event_id::text, '')::text AS event_id
FROM transactions t
LEFT JOIN subscription_postings p ON p.transaction_id = t.id
LEFT JOIN event_items i ON i.transaction_id = t.id
WHERE t.user_id = $1 AND to_char(t.txn_date, 'YYYY') = sqlc.arg(year)::text
ORDER BY t.txn_date, t.created_at;

-- name: ListTransactionsByDateRange :many
SELECT * FROM transactions
WHERE user_id = $1
  AND txn_date >= sqlc.arg(from_date)
  AND txn_date <= sqlc.arg(to_date)
  AND kind <> 'settlement'
ORDER BY txn_date, created_at;

-- name: SumEssentialSpendByMonths :many
SELECT to_char(txn_date, 'YYYY-MM') AS month,
       COALESCE(SUM(amount), 0)::numeric AS total
FROM transactions
WHERE user_id = $1
  AND section = 'essential'
  AND kind <> 'settlement'
  AND to_char(txn_date, 'YYYY-MM') = ANY($2::text[])
GROUP BY 1;

-- name: SumDashboardMonthly :one
SELECT
  COALESCE(SUM(amount) FILTER (WHERE section = 'income'), 0)::numeric AS income,
  COALESCE(SUM(amount) FILTER (
    WHERE section IN ('essential','flexible','daily')
      AND kind IN ('cash','settlement')
  ), 0)::numeric AS cash_flow,
  COALESCE(SUM(amount) FILTER (
    WHERE section IN ('essential','flexible','daily')
      AND kind IN ('cash','credit')
  ), 0)::numeric AS monthly_cost,
  COALESCE(SUM(amount) FILTER (
    WHERE section = 'essential' AND kind <> 'settlement'
  ), 0)::numeric AS essential_sum,
  COALESCE(SUM(amount) FILTER (
    WHERE section = 'flexible' AND kind <> 'settlement'
  ), 0)::numeric AS flexible_sum,
  COALESCE(SUM(amount) FILTER (
    WHERE section = 'daily' AND kind <> 'settlement'
  ), 0)::numeric AS daily_sum,
  COUNT(*) FILTER (
    WHERE section IN ('essential','flexible','daily')
      AND kind = 'credit'
      AND NOT EXISTS (
        SELECT 1 FROM settlement_links sl WHERE sl.credit_id = transactions.id
      )
  )::bigint AS outstanding_credits_count,
  COALESCE(SUM(amount) FILTER (
    WHERE section IN ('essential','flexible','daily')
      AND kind = 'credit'
      AND NOT EXISTS (
        SELECT 1 FROM settlement_links sl WHERE sl.credit_id = transactions.id
      )
  ), 0)::numeric AS outstanding_credits_total
FROM transactions
WHERE user_id = $1
  AND txn_date >= sqlc.arg(from_date)
  AND txn_date <  sqlc.arg(to_date);

-- name: SumCreditUsage :one
-- Total + count of expense credit transactions in a half-open [from, to) date
-- window. Settlement state is irrelevant: settled and unsettled credits both
-- count as incurred credit spend.
SELECT
  COALESCE(SUM(amount), 0)::numeric AS total,
  COUNT(*)::bigint AS count
FROM transactions
WHERE user_id = sqlc.arg(user_id)
  AND txn_date >= sqlc.arg(from_date)
  AND txn_date <  sqlc.arg(to_date)
  AND section IN ('essential','flexible','daily')
  AND kind = 'credit';

-- name: ListCreditTransactionsByDateRange :many
-- Expense credit rows in a half-open [from, to) date window, for the credit
-- drill-down. Mirrors SumCreditUsage's filter so totals reconcile.
SELECT * FROM transactions
WHERE user_id = sqlc.arg(user_id)
  AND txn_date >= sqlc.arg(from_date)
  AND txn_date <  sqlc.arg(to_date)
  AND section IN ('essential','flexible','daily')
  AND kind = 'credit'
ORDER BY txn_date, created_at;

-- name: GetTransaction :one
SELECT * FROM transactions
WHERE id = $1 AND user_id = $2;

-- name: InsertTransaction :one
INSERT INTO transactions (user_id, section, category, amount, txn_date, kind)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING *;

-- name: UpdateTransaction :one
UPDATE transactions
SET section    = $3,
    category   = $4,
    amount     = $5,
    txn_date   = $6,
    kind       = $7,
    updated_at = now()
WHERE id = $1 AND user_id = $2
RETURNING *;

-- name: DeleteTransaction :exec
DELETE FROM transactions
WHERE id = $1 AND user_id = $2;

-- name: DailyCategorySuggestions :many
-- Distinct non-settlement daily categories for ghost autocomplete.
SELECT DISTINCT category FROM transactions
WHERE user_id = $1 AND section = 'daily' AND kind <> 'settlement' AND category <> ''
ORDER BY category;

-- name: IncomeCategorySuggestions :many
-- Distinct income source categories for ghost autocomplete.
SELECT DISTINCT category FROM transactions
WHERE user_id = $1 AND section = 'income' AND category <> ''
ORDER BY category;

-- ---- settlement links --------------------------------------------------

-- name: ListSettlementLinksByMonth :many
-- All (settlement_id, credit_id) pairs where the SETTLEMENT falls in the month.
SELECT sl.settlement_id, sl.credit_id
FROM settlement_links sl
JOIN transactions s ON s.id = sl.settlement_id
WHERE s.user_id = $1 AND to_char(s.txn_date, 'YYYY-MM') = sqlc.arg(month)::text;

-- name: ListSettlementLinksByYear :many
SELECT sl.settlement_id, sl.credit_id
FROM settlement_links sl
JOIN transactions s ON s.id = sl.settlement_id
WHERE s.user_id = $1 AND to_char(s.txn_date, 'YYYY') = sqlc.arg(year)::text;

-- name: ListLinksForSettlement :many
SELECT credit_id FROM settlement_links WHERE settlement_id = $1;

-- name: DeleteSettlementLinks :exec
DELETE FROM settlement_links WHERE settlement_id = $1;

-- name: InsertSettlementLink :exec
INSERT INTO settlement_links (settlement_id, credit_id)
VALUES ($1, $2)
ON CONFLICT DO NOTHING;

-- name: SettledCreditIdsByMonth :many
-- Credit ids (in this month) that some settlement references — for "Settled" chips.
SELECT DISTINCT sl.credit_id
FROM settlement_links sl
JOIN transactions c ON c.id = sl.credit_id
WHERE c.user_id = $1 AND to_char(c.txn_date, 'YYYY-MM') = sqlc.arg(month)::text;

-- name: OpenCreditsForSection :many
-- Open (unsettled) credits in a section, newest first — candidates for a settlement
-- picker. Excludes any credit already linked to a settlement other than the one
-- currently being edited (exclude_settlement).
SELECT t.* FROM transactions t
WHERE t.user_id = $1
  AND t.section = $2
  AND t.kind = 'credit'
  AND NOT EXISTS (
      SELECT 1 FROM settlement_links sl
      WHERE sl.credit_id = t.id
        AND sl.settlement_id <> sqlc.arg(exclude_settlement)
  )
ORDER BY t.txn_date DESC, t.created_at DESC;
