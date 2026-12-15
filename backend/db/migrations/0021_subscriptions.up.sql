CREATE TABLE subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
    amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
    kind txn_kind NOT NULL CHECK (kind IN ('cash', 'credit')),
    due_day INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 31),
    next_due DATE NOT NULL,
    stopped_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX subscriptions_active_name ON subscriptions (user_id, lower(name)) WHERE stopped_at IS NULL;
CREATE INDEX subscriptions_due ON subscriptions (next_due) WHERE stopped_at IS NULL;

-- Keep the billing month even if the user subsequently edits or deletes the expense.
CREATE TABLE subscription_postings (
    subscription_id UUID NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
    billing_month DATE NOT NULL CHECK (extract(day FROM billing_month) = 1),
    transaction_id UUID UNIQUE REFERENCES transactions(id) ON DELETE SET NULL,
    PRIMARY KEY (subscription_id, billing_month)
);
