package api

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"go.opentelemetry.io/otel/attribute"

	"github.com/ledger/backend/internal/db"
	"github.com/ledger/backend/internal/money"
)

type subscriptionInput struct {
	Name      string       `json:"name"`
	Amount    money.Number `json:"amount"`
	Kind      db.TxnKind   `json:"kind"`
	DueDay    int32        `json:"due_day"`
	Frequency string       `json:"frequency"`
	NextDue   string       `json:"next_due"`
}

type subscriptionDTO struct {
	ID uuid.UUID `json:"id"`
	subscriptionInput
	BilledThisMonth bool `json:"billed_this_month"`
}

func subscriptionToDTO(sub db.Subscription, billed bool) subscriptionDTO {
	return subscriptionDTO{
		ID: sub.ID, BilledThisMonth: billed,
		subscriptionInput: subscriptionInput{
			Frequency: sub.Frequency, NextDue: dateToString(sub.NextDue),
			Name: sub.Name, Amount: numericToJSONNumber(sub.Amount), Kind: sub.Kind, DueDay: sub.DueDay,
		},
	}
}

func (s *Server) handleListSubscriptions(w http.ResponseWriter, r *http.Request) {
	ctx, uid := r.Context(), userID(r)
	today := subscriptionToday(s.now())
	op := subscriptionRequest(r)
	op.stage = "list_schedules"
	subs, err := s.q.ListSubscriptions(ctx, db.ListSubscriptionsParams{UserID: uid, BillingMonth: subscriptionDate(today, 1)})
	if err != nil {
		op.failure(err)
		writeErr(w, 500, "Could not load subscriptions")
		return
	}
	// Old template labels are suggestions only. Never infer a payment from a label.
	op.stage = "list_suggestions"
	labels, err := s.q.ListTemplatesBySection(ctx, db.ListTemplatesBySectionParams{UserID: uid, Section: db.SectionFlexible})
	if err != nil {
		op.failure(err)
		writeErr(w, 500, "Could not load subscription names")
		return
	}
	items := make([]subscriptionDTO, 0, len(subs))
	for _, sub := range subs {
		items = append(items, subscriptionToDTO(sub.Subscription, sub.BilledThisMonth))
	}
	names := make([]string, 0, len(labels))
	for _, label := range labels {
		names = append(names, label.Label)
	}
	op.stage = "loaded"
	op.attrs = append(op.attrs, attribute.Int("subscription.count", len(items)), attribute.Int("subscription.suggestion_count", len(names)))
	writeJSON(w, 200, map[string]any{
		"subscriptions": items, "suggestions": names, "today": today.Format(time.DateOnly),
	})
}

func (s *Server) handleSaveSubscription(w http.ResponseWriter, r *http.Request) {
	op := subscriptionRequest(r)
	var in subscriptionInput
	if err := readJSON(r, &in); err != nil {
		op.reject(w, "invalid_body", err.Error())
		return
	}
	in.Name = strings.TrimSpace(in.Name)
	today := subscriptionToday(s.now())
	legacy := in.Frequency == ""
	if legacy {
		in.Frequency = "monthly"
	}
	nextDue, dateErr := parseDate(in.NextDue)
	amount, err := decimalToNumeric(in.Amount)
	switch {
	case in.Name == "" || len([]rune(in.Name)) > maxTransactionCategoryRunes:
		op.reject(w, "invalid_name", "Enter a subscription name of 1 to 200 characters")
		return
	case err != nil || amount.Int.Sign() <= 0:
		op.reject(w, "invalid_amount", "Enter a positive amount with at most two decimal places")
		return
	case in.Kind != db.TxnKindCash && in.Kind != db.TxnKindCredit:
		op.reject(w, "invalid_kind", "Choose cash or credit card")
		return
	case frequencyMonths[in.Frequency] == 0:
		op.reject(w, "invalid_frequency", "Choose a valid billing frequency")
		return
	case in.Frequency != "monthly":
		if dateErr != nil || nextDue.Time.Before(today) {
			op.reject(w, "invalid_renewal", "Choose a renewal date of today or later")
			return
		}
		in.DueDay = int32(nextDue.Time.Day())
	case in.DueDay < 1 || in.DueDay > 31:
		op.reject(w, "invalid_day", "Choose a day from 1 to 31")
		return
	default:
		nextDue = subscriptionDate(today, in.DueDay)
	}
	op.frequency = in.Frequency
	var id uuid.UUID
	if r.Method == http.MethodPut {
		id, err = uuid.Parse(chi.URLParam(r, "id"))
		if err != nil {
			op.reject(w, "invalid_id", "Invalid subscription ID")
			return
		}
	}

	ctx, uid := r.Context(), userID(r)
	var sub db.Subscription
	var billed bool
	alreadyBilled := errors.New("This month is already recorded. Choose a renewal date next month or later")
	missingFrequency := errors.New("Refresh subscriptions before changing a non-monthly plan")
	err = op.transact(ctx, s, func(q *db.Queries) error {
		var err error
		if r.Method == http.MethodPost {
			op.stage = "create_schedule"
			sub, err = q.CreateSubscription(ctx, db.CreateSubscriptionParams{
				UserID: uid, Name: in.Name, Amount: amount, Kind: in.Kind,
				Frequency: in.Frequency, DueDay: in.DueDay, NextDue: nextDue,
			})
		} else {
			// Settle missed dates at the old price. Never move back into a posted month.
			current, lockErr := op.lockAndPostDue(ctx, q, uid, id, today)
			if lockErr != nil {
				return lockErr
			}
			if legacy && current.Frequency != "monthly" {
				op.stage = "missing_frequency"
				return missingFrequency
			}
			start := subscriptionDate(today, 1)
			op.attrs = append(op.attrs, attribute.Bool("subscription.frequency_changed", current.Frequency != in.Frequency))
			op.stage = "check_billing_month"
			billed, err = q.HasSubscriptionPosting(ctx, db.HasSubscriptionPostingParams{SubscriptionID: id, BillingMonth: start})
			if err != nil {
				return err
			}
			if in.Frequency == "monthly" {
				if billed {
					nextDue = subscriptionDate(start.Time.AddDate(0, 1, 0), in.DueDay)
				}
			} else {
				if billed && nextDue.Time.Before(start.Time.AddDate(0, 1, 0)) {
					op.stage = "already_billed"
					return alreadyBilled
				}
				// A price-only edit in February must not turn a 31st into a 28th.
				if current.Frequency == in.Frequency && nextDue.Time.Equal(current.NextDue.Time) {
					in.DueDay = current.DueDay
				}
			}
			op.stage = "update_schedule"
			sub, err = q.UpdateSubscription(ctx, db.UpdateSubscriptionParams{
				ID: id, UserID: uid, Name: in.Name, Amount: amount, Kind: in.Kind,
				Frequency: in.Frequency, DueDay: in.DueDay, NextDue: nextDue,
			})
		}
		if err != nil {
			return err
		}
		op.attrs = append(op.attrs, attribute.Bool("subscription.due_now", !sub.NextDue.Time.After(today)),
			attribute.Bool("subscription.previously_billed", billed))
		billed = billed || !sub.NextDue.Time.After(today)
		op.identify(sub)
		return op.postDue(ctx, q, &sub, today)
	})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		op.stage = "not_found"
		writeErr(w, 404, "Subscription not found")
	case errors.Is(err, alreadyBilled), errors.Is(err, missingFrequency):
		writeErr(w, 409, err.Error())
	case isUniqueViolation(err) && (op.stage == "create_schedule" || op.stage == "update_schedule"):
		op.stage = "duplicate_name"
		writeErr(w, 409, "A subscription with this name already exists")
	case err != nil:
		writeErr(w, 500, "Could not save subscription")
	case r.Method == http.MethodPost:
		writeJSON(w, 201, subscriptionToDTO(sub, billed))
	default:
		writeJSON(w, 200, subscriptionToDTO(sub, billed))
	}
}

func (s *Server) handleStopSubscription(w http.ResponseWriter, r *http.Request) {
	op := subscriptionRequest(r)
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		op.reject(w, "invalid_id", "Invalid subscription ID")
		return
	}
	ctx, uid := r.Context(), userID(r)
	err = op.transact(ctx, s, func(q *db.Queries) error {
		if _, err := op.lockAndPostDue(ctx, q, uid, id, subscriptionToday(s.now())); err != nil {
			return err
		}
		op.stage = "stop_schedule"
		return q.StopSubscription(ctx, db.StopSubscriptionParams{ID: id, UserID: uid})
	})
	if errors.Is(err, pgx.ErrNoRows) {
		op.stage = "not_found"
		writeErr(w, 404, "Subscription not found")
	} else if err != nil {
		writeErr(w, 500, "Could not stop subscription")
	} else {
		w.WriteHeader(http.StatusNoContent)
	}
}
