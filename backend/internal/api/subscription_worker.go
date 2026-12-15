package api

import (
	"context"
	"errors"
	stdlog "log"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/log"

	"github.com/ledger/backend/internal/db"
)

// Pennywise uses the Indian calendar day, independent of the server's timezone.
// Represent date-only values at UTC midnight, just like parseDate and pgx DATE.
func subscriptionToday(now time.Time) time.Time {
	y, m, d := now.In(time.FixedZone("IST", 19800)).Date()
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}

func subscriptionDate(month time.Time, day int32) pgtype.Date {
	y, m, _ := month.Date()
	d := clampDay(int(day), daysInMonth(y, m))
	return pgtype.Date{Time: time.Date(y, m, d, 0, 0, 0, 0, time.UTC), Valid: true}
}

// Always advance from the first of the billing month. Adding months directly
// to the 31st can skip a month; advancing from a clamped date loses the anchor.
var frequencyMonths = map[string]int{
	"monthly": 1, "quarterly": 3, "half_yearly": 6, "yearly": 12,
}

// Run on startup as well as at the day boundary; a failed pass is retried
// without waiting until tomorrow. No browser or open-month request is needed.
func (s *Server) RunSubscriptions(ctx context.Context) {
	subscriptionLog(ctx, log.SeverityInfo, "subscription.worker.started")
	defer subscriptionLog(ctx, log.SeverityInfo, "subscription.worker.stopped")
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	retry := false
	for ctx.Err() == nil {
		if retry {
			subscriptionLog(ctx, log.SeverityInfo, "subscription.worker.retry")
		}
		retry = s.postSubscriptions(ctx) != nil && ctx.Err() == nil
		if retry {
			stdlog.Print("subscription processing failed; retrying next poll")
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (s *Server) postSubscriptions(ctx context.Context) error {
	ctx, span := otel.Tracer(subscriptionScope).Start(ctx, "subscription.sweep")
	defer span.End()
	sweep := s.subscriptions.start("sweep")
	sweep.stage = "scan"
	today := subscriptionToday(s.now())
	due, err := s.q.ListDueSubscriptions(ctx, pgtype.Date{Time: today, Valid: true})
	if err != nil {
		sweep.failure(err)
		sweep.finish(ctx, workerOutcome(ctx, err))
		return err
	}

	sweep.attrs = append(sweep.attrs, attribute.Int("subscription.due_count", len(due)))
	if len(due) == 0 {
		sweep.finish(ctx, "idle")
		return nil
	}
	sweep.stage = "process"
	var firstErr error
	var processed, failed, skipped int
	for _, row := range due {
		if ctx.Err() != nil {
			firstErr = ctx.Err()
			break
		}
		outcome, err := s.processSubscription(ctx, row, today)
		switch outcome {
		case "success":
			processed++
		case "skipped":
			skipped++
		default:
			failed++
			if firstErr == nil {
				firstErr = err
			}
		}
	}
	sweep.attrs = append(sweep.attrs,
		attribute.Int("subscription.processed_count", processed), attribute.Int("subscription.failed_count", failed),
		attribute.Int("subscription.skipped_count", skipped))
	sweep.finish(ctx, workerOutcome(ctx, firstErr))
	return firstErr
}

func workerOutcome(ctx context.Context, err error) string {
	if err == nil {
		return "success"
	}
	if ctx.Err() != nil {
		return "cancelled"
	}
	return "failed"
}

func (s *Server) processSubscription(ctx context.Context, row db.ListDueSubscriptionsRow, today time.Time) (string, error) {
	ctx, span := otel.Tracer(subscriptionScope).Start(ctx, "subscription.renewal")
	defer span.End()
	op := s.subscriptions.start("renewal")
	op.id = row.ID
	err := op.transact(ctx, s, func(q *db.Queries) error {
		_, err := op.lockAndPostDue(ctx, q, row.UserID, row.ID, today)
		return err
	})
	outcome := workerOutcome(ctx, err)
	switch {
	case errors.Is(err, pgx.ErrNoRows) && op.stage == "lock":
		// Stopped between scan and row lock.
		op.stage, outcome, err = "no_longer_active", "skipped", nil
	case err == nil && len(op.pending) == 0:
		// A concurrent worker already advanced this schedule.
		op.stage, outcome = "already_advanced", "skipped"
	}
	op.finish(ctx, outcome)
	return outcome, err
}

func (op *subscriptionOp) lockAndPostDue(ctx context.Context, q *db.Queries, uid, id uuid.UUID, today time.Time) (db.Subscription, error) {
	op.stage = "lock"
	sub, err := q.LockSubscription(ctx, db.LockSubscriptionParams{ID: id, UserID: uid})
	if err != nil {
		return sub, err
	}
	op.identify(sub)
	err = op.postDue(ctx, q, &sub, today)
	return sub, err
}

// Caller holds the subscription row lock. Expenses, links and the next due
// date commit together, so concurrent workers and restarts cannot double-post.
func (op *subscriptionOp) postDue(ctx context.Context, q *db.Queries, sub *db.Subscription, today time.Time) error {
	if sub.NextDue.Time.After(today) {
		return nil
	}
	op.stage = "frequency"
	months := frequencyMonths[sub.Frequency]
	if months == 0 {
		return errors.New("invalid subscription frequency")
	}
	for !sub.NextDue.Time.After(today) {
		start := subscriptionDate(sub.NextDue.Time, 1)
		end := pgtype.Date{Time: start.Time.AddDate(0, 1, 0), Valid: true}
		event := postingEvent{action: "matched", frequency: sub.Frequency,
			catchUp: sub.NextDue.Time.Before(today), clamped: sub.NextDue.Time.Day() != int(sub.DueDay)}
		op.stage = "find_expense"
		txn, err := q.FindSubscriptionExpense(ctx, db.FindSubscriptionExpenseParams{
			UserID: sub.UserID, Name: sub.Name, Kind: sub.Kind, Amount: sub.Amount,
			MonthStart: start, MonthEnd: end,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			op.stage, event.action = "insert_expense", "created"
			txn, err = q.InsertTransaction(ctx, db.InsertTransactionParams{
				UserID: sub.UserID, Section: db.SectionFlexible, Category: sub.Name,
				Amount: sub.Amount, Kind: sub.Kind, TxnDate: sub.NextDue,
			})
		} else if err == nil && txn.Amount.Int.Sign() == 0 {
			op.stage, event.action = "fill_template", "template_filled"
			txn, err = q.UpdateTransaction(ctx, db.UpdateTransactionParams{
				ID: txn.ID, UserID: sub.UserID, Section: db.SectionFlexible, Category: sub.Name,
				Amount: sub.Amount, Kind: sub.Kind, TxnDate: sub.NextDue,
			})
		}
		if err != nil {
			return err
		}
		op.stage = "link_posting"
		if err := q.InsertSubscriptionPosting(ctx, db.InsertSubscriptionPostingParams{
			SubscriptionID: sub.ID, BillingMonth: start, TransactionID: txn.ID,
		}); err != nil {
			return err
		}
		op.pending = append(op.pending, event)
		sub.NextDue = subscriptionDate(start.Time.AddDate(0, months, 0), sub.DueDay)
	}
	op.stage = "advance_schedule"
	return q.AdvanceSubscription(ctx, db.AdvanceSubscriptionParams{ID: sub.ID, UserID: sub.UserID, NextDue: sub.NextDue})
}
