package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/ledger/backend/internal/db"
	"github.com/ledger/backend/internal/money"
)

var (
	monthRe = regexp.MustCompile(`^\d{4}-\d{2}$`)
	yearRe  = regexp.MustCompile(`^\d{4}$`)
	dateRe  = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
)

const noExportRowsMessage = "no transactions to export for the selected date range"

// handleListTransactions returns the rows for ?month=YYYY-MM or ?year=YYYY,
// decorated with settlement links (settles) and the derived "settled" flag.
func (s *Server) handleListTransactions(w http.ResponseWriter, r *http.Request) {
	uid := userID(r)
	ctx := r.Context()

	var (
		out     []TransactionDTO
		links   []db.SettlementLink
		settled []uuid.UUID
		err     error
	)

	if month := r.URL.Query().Get("month"); month != "" {
		if !monthRe.MatchString(month) {
			writeErr(w, http.StatusBadRequest, "month must be YYYY-MM")
			return
		}
		var rows []db.ListTransactionsByMonthRow
		rows, err = s.q.ListTransactionsByMonth(ctx, db.ListTransactionsByMonthParams{UserID: uid, Month: month})
		out = make([]TransactionDTO, len(rows))
		for i, row := range rows {
			out[i] = txnToDTO(row.Transaction)
			out[i].SubscriptionID = row.SubscriptionID
			out[i].EventID = row.EventID
		}
		if err == nil {
			links, err = s.q.ListSettlementLinksByMonth(ctx, db.ListSettlementLinksByMonthParams{UserID: uid, Month: month})
		}
		if err == nil {
			settled, err = s.q.SettledCreditIdsByMonth(ctx, db.SettledCreditIdsByMonthParams{UserID: uid, Month: month})
		}
	} else if year := r.URL.Query().Get("year"); year != "" {
		if !yearRe.MatchString(year) {
			writeErr(w, http.StatusBadRequest, "year must be YYYY")
			return
		}
		var rows []db.ListTransactionsByYearRow
		rows, err = s.q.ListTransactionsByYear(ctx, db.ListTransactionsByYearParams{UserID: uid, Year: year})
		out = make([]TransactionDTO, len(rows))
		for i, row := range rows {
			out[i] = txnToDTO(row.Transaction)
			out[i].SubscriptionID = row.SubscriptionID
			out[i].EventID = row.EventID
		}
		if err == nil {
			links, err = s.q.ListSettlementLinksByYear(ctx, db.ListSettlementLinksByYearParams{UserID: uid, Year: year})
		}
		for _, l := range links {
			settled = append(settled, l.CreditID)
		}
	} else {
		writeErr(w, http.StatusBadRequest, "month or year query param required")
		return
	}

	if err != nil {
		writeErr(w, http.StatusInternalServerError, "could not load transactions")
		return
	}

	// settlement_id -> [credit ids]
	bySettlement := map[string][]string{}
	for _, l := range links {
		id := l.SettlementID.String()
		bySettlement[id] = append(bySettlement[id], l.CreditID.String())
	}
	settledSet := map[string]bool{}
	for _, id := range settled {
		settledSet[id.String()] = true
	}

	for i := range out {
		dto := &out[i]
		switch dto.Kind {
		case string(db.TxnKindSettlement):
			dto.Settles = bySettlement[dto.ID]
			if dto.Settles == nil {
				dto.Settles = []string{}
			}
		case string(db.TxnKindCredit):
			dto.Settled = settledSet[dto.ID]
		}
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleExportTransactions(w http.ResponseWriter, r *http.Request) {
	from, to, err := validateExportRange(r.URL.Query().Get("from"), r.URL.Query().Get("to"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}

	txns, err := s.q.ListTransactionsByDateRange(r.Context(), db.ListTransactionsByDateRangeParams{
		UserID:   userID(r),
		FromDate: from,
		ToDate:   to,
	})
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "could not export transactions")
		return
	}
	if err := ensureExportTransactions(txns); err != nil {
		writeErr(w, http.StatusNotFound, err.Error())
		return
	}

	currency := "INR"
	settings, err := s.q.GetSettings(r.Context(), userID(r))
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		writeErr(w, http.StatusInternalServerError, "could not export transactions")
		return
	}
	if err == nil && settings.Currency != "" {
		currency = settings.Currency
	}

	filename := fmt.Sprintf("pennywise-transactions-%s_%s.csv", dateToString(from), dateToString(to))
	if err := writeCSV(w, filename, exportTransactionRows(txns, currency)); err != nil {
		return
	}
}

type txnInput struct {
	Section          string       `json:"section"`
	Category         string       `json:"category"`
	Amount           money.Number `json:"amount"`
	Date             string       `json:"date"`
	Kind             string       `json:"kind"`
	Settles          []string     `json:"settles"`
	SMSDraftID       string       `json:"sms_draft_id,omitempty"`
	SMSDraftRevision int          `json:"sms_draft_revision,omitempty"`
}

type txnPatchInput struct {
	Section  *string       `json:"section"`
	Category *string       `json:"category"`
	Amount   *money.Number `json:"amount"`
	Date     *string       `json:"date"`
	Kind     *string       `json:"kind"`
	Settles  *[]string     `json:"settles"`
}

func (s *Server) handleCreateTransaction(w http.ResponseWriter, r *http.Request) {
	var in txnInput
	if err := readJSON(r, &in); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	values := transactionValues{
		Section: &in.Section, Category: &in.Category, Amount: numberOrNil(in.Amount), Date: &in.Date, Kind: &in.Kind,
	}
	if issues := validateTransactionValues(values, true, in.SMSDraftID == ""); len(issues) > 0 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "validation failed", "issues": issues})
		return
	}
	d, _ := parseDate(in.Date)
	amount, _ := decimalToNumeric(in.Amount)

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "could not create transaction")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := s.q.WithTx(tx)
	key, ok := claimIdempotencyKey(w, r, qtx, in)
	if !ok {
		return
	}

	var smsSource uuid.UUID
	if in.SMSDraftID != "" {
		if amount.Int.Sign() <= 0 {
			writeErr(w, 400, "SMS draft amount must be greater than zero")
			return
		}
		if len(in.Settles) > 0 {
			writeErr(w, 400, "SMS drafts cannot link settlements")
			return
		}
		smsSource, err = lockSMSDraft(r, tx, in.SMSDraftID, in.SMSDraftRevision)
		if err != nil {
			writeSMSReviewError(w, err)
			return
		}
		// Currency is not a transaction column. Never silently reinterpret a draft.
		var currencyMatches bool
		err = tx.QueryRow(r.Context(), `SELECT d.currency=COALESCE(NULLIF(st.currency,''),'INR')
 FROM sms_transaction_drafts d LEFT JOIN user_settings st ON st.user_id=d.user_id
 WHERE d.source_sms_id=$1`, smsSource).Scan(&currencyMatches)
		if err != nil {
			writeErr(w, 500, "could not check draft currency")
			return
		}
		if !currencyMatches {
			writeErr(w, 409, "draft currency differs from your ledger currency")
			return
		}
	}

	created, err := qtx.InsertTransaction(r.Context(), db.InsertTransactionParams{
		UserID: userID(r), Section: db.Section(in.Section), Category: strings.TrimSpace(in.Category),
		Amount: amount, TxnDate: d, Kind: db.TxnKind(in.Kind),
	})
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "could not create transaction")
		return
	}
	if in.Kind == "settlement" {
		if err := replaceLinks(r.Context(), qtx, created.ID, in.Settles); err != nil {
			writeErr(w, http.StatusBadRequest, "could not link credits")
			return
		}
	}
	if in.SMSDraftID != "" {
		_, err = tx.Exec(r.Context(), `UPDATE sms_transaction_drafts SET section=$2,category=$3,amount=$4,txn_date=$5,kind=$6,revision=revision+1,updated_at=now() WHERE source_sms_id=$1`, smsSource, in.Section, strings.TrimSpace(in.Category), amount, d, in.Kind)
		if err == nil {
			_, err = tx.Exec(r.Context(), `UPDATE sms_suggestions SET status='approved',transaction_id=$2,updated_at=now() WHERE id=$1`, smsSource, created.ID)
		}
		if err != nil {
			writeErr(w, 500, "could not approve SMS draft")
			return
		}
	}

	dto := txnToDTO(created)
	if in.Kind == "settlement" {
		dto.Settles = in.Settles
	}
	if err := saveIdempotentResponse(r.Context(), qtx, userID(r), key, dto); err != nil {
		writeErr(w, http.StatusInternalServerError, "could not create transaction")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeErr(w, http.StatusInternalServerError, "could not create transaction")
		return
	}
	writeJSON(w, http.StatusCreated, dto)
}

// transactionEditable reports whether a transaction may be changed directly,
// writing the error response when it belongs to a reserve operation or an event.
func (s *Server) transactionEditable(w http.ResponseWriter, r *http.Request, id uuid.UUID) bool {
	if _, err := s.q.GetGeneratedReserveTransaction(r.Context(), db.GetGeneratedReserveTransactionParams{TransactionID: id, UserID: userID(r)}); err == nil {
		writeErr(w, http.StatusConflict, "generated reserve transactions must be changed through their reserve operation")
		return false
	}
	locked, err := s.q.IsEventTransaction(r.Context(), db.IsEventTransactionParams{TransactionID: id, UserID: userID(r)})
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "could not check transaction")
		return false
	}
	if locked {
		writeErr(w, http.StatusConflict, "this transaction belongs to an event; change it from the event")
		return false
	}
	return true
}

func (s *Server) handleUpdateTransaction(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, "invalid id")
		return
	}
	if !s.transactionEditable(w, r, id) {
		return
	}
	var patch txnPatchInput
	if err := readJSON(r, &patch); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}

	cur, err := s.q.GetTransaction(r.Context(), db.GetTransactionParams{ID: id, UserID: userID(r)})
	if err != nil {
		writeErr(w, http.StatusNotFound, "transaction not found")
		return
	}

	section := string(cur.Section)
	category := cur.Category
	amountNumber := numericToJSONNumber(cur.Amount)
	date := dateToString(cur.TxnDate)
	kind := string(cur.Kind)
	if patch.Section != nil {
		section = *patch.Section
	}
	if patch.Category != nil {
		category = *patch.Category
	}
	if patch.Amount != nil {
		amountNumber = *patch.Amount
	}
	if patch.Date != nil {
		date = *patch.Date
	}
	if patch.Kind != nil {
		kind = *patch.Kind
	}

	values := transactionValues{
		Section: &section, Category: &category, Amount: &amountNumber, Date: &date, Kind: &kind,
	}
	if issues := validateTransactionValues(values, true, true); len(issues) > 0 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "validation failed", "issues": issues})
		return
	}
	parsedDate, _ := parseDate(date)
	parsedAmount, _ := decimalToNumeric(amountNumber)
	params := db.UpdateTransactionParams{
		ID: id, UserID: userID(r),
		Section: db.Section(section), Category: strings.TrimSpace(category), Amount: parsedAmount,
		TxnDate: parsedDate, Kind: db.TxnKind(kind),
	}

	fieldsUnchanged := params.Section == cur.Section &&
		params.Category == cur.Category &&
		numToFloat(params.Amount) == numToFloat(cur.Amount) &&
		dateToString(params.TxnDate) == dateToString(cur.TxnDate) &&
		params.Kind == cur.Kind

	if fieldsUnchanged && patch.Settles == nil {
		// No-op PATCH: preserve updated_at so Record recent-order does not jump.
		writeJSON(w, http.StatusOK, settlementDTO(s, r.Context(), cur))
		return
	}
	if fieldsUnchanged && patch.Settles != nil {
		curLinks, err := s.q.ListLinksForSettlement(r.Context(), cur.ID)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "could not update transaction")
			return
		}
		if settleIDSetsEqual(uuidsToStrings(curLinks), *patch.Settles) {
			writeJSON(w, http.StatusOK, settlementDTO(s, r.Context(), cur))
			return
		}
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "could not update transaction")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := s.q.WithTx(tx)

	updated, err := qtx.UpdateTransaction(r.Context(), params)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "could not update transaction")
		return
	}

	// Reconcile settlement links: a row that is no longer a settlement loses all
	// links; otherwise apply the provided set when present.
	if updated.Kind != db.TxnKindSettlement {
		if err := qtx.DeleteSettlementLinks(r.Context(), updated.ID); err != nil {
			writeErr(w, http.StatusInternalServerError, "could not update links")
			return
		}
	} else if patch.Settles != nil {
		if err := replaceLinks(r.Context(), qtx, updated.ID, *patch.Settles); err != nil {
			writeErr(w, http.StatusBadRequest, "could not link credits")
			return
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeErr(w, http.StatusInternalServerError, "could not update transaction")
		return
	}

	writeJSON(w, http.StatusOK, settlementDTO(s, r.Context(), updated))
}

func (s *Server) handleDeleteTransaction(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, "invalid id")
		return
	}
	if !s.transactionEditable(w, r, id) {
		return
	}
	if err := s.q.DeleteTransaction(r.Context(), db.DeleteTransactionParams{ID: id, UserID: userID(r)}); err != nil {
		writeErr(w, http.StatusInternalServerError, "could not delete transaction")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleOpenCredits(w http.ResponseWriter, r *http.Request) {
	section := chi.URLParam(r, "section")
	if !validSection(section) {
		writeErr(w, http.StatusBadRequest, "invalid section")
		return
	}
	exclude := uuid.Nil
	if ex := r.URL.Query().Get("exclude"); ex != "" {
		if id, err := uuid.Parse(ex); err == nil {
			exclude = id
		}
	}
	rows, err := s.q.OpenCreditsForSection(r.Context(), db.OpenCreditsForSectionParams{
		UserID: userID(r), Section: db.Section(section), ExcludeSettlement: exclude,
	})
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "could not load open credits")
		return
	}
	out := make([]TransactionDTO, 0, len(rows))
	for _, t := range rows {
		out = append(out, txnToDTO(t))
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleDailySuggestions(w http.ResponseWriter, r *http.Request) {
	cats, err := s.q.DailyCategorySuggestions(r.Context(), userID(r))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "could not load suggestions")
		return
	}
	if cats == nil {
		cats = []string{}
	}
	writeJSON(w, http.StatusOK, cats)
}

func (s *Server) handleIncomeSuggestions(w http.ResponseWriter, r *http.Request) {
	cats, err := s.q.IncomeCategorySuggestions(r.Context(), userID(r))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "could not load suggestions")
		return
	}
	if cats == nil {
		cats = []string{}
	}
	writeJSON(w, http.StatusOK, cats)
}

// ---- helpers --------------------------------------------------------------

func settlementDTO(s *Server, ctx context.Context, t db.Transaction) TransactionDTO {
	dto := txnToDTO(t)
	if t.Kind == db.TxnKindSettlement {
		ids, _ := s.q.ListLinksForSettlement(ctx, t.ID)
		dto.Settles = uuidsToStrings(ids)
	}
	return dto
}

func settleIDSetsEqual(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	seen := make(map[string]struct{}, len(a))
	for _, id := range a {
		seen[id] = struct{}{}
	}
	for _, id := range b {
		if _, ok := seen[id]; !ok {
			return false
		}
	}
	return true
}

func replaceLinks(ctx context.Context, q *db.Queries, settlementID uuid.UUID, creditIDs []string) error {
	if err := q.DeleteSettlementLinks(ctx, settlementID); err != nil {
		return err
	}
	for _, raw := range creditIDs {
		cid, err := uuid.Parse(raw)
		if err != nil {
			return err
		}
		if err := q.InsertSettlementLink(ctx, db.InsertSettlementLinkParams{SettlementID: settlementID, CreditID: cid}); err != nil {
			return err
		}
	}
	return nil
}

func uuidsToStrings(ids []uuid.UUID) []string {
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		out = append(out, id.String())
	}
	return out
}

func validSection(s string) bool {
	return s == "essential" || s == "flexible" || s == "daily" || s == "income"
}

func validKind(k string) bool {
	return k == "cash" || k == "credit" || k == "settlement"
}

func validateExportRange(fromRaw, toRaw string) (pgFrom pgtype.Date, pgTo pgtype.Date, err error) {
	if !dateRe.MatchString(fromRaw) || !dateRe.MatchString(toRaw) {
		return pgtype.Date{}, pgtype.Date{}, errors.New("from and to must be YYYY-MM-DD")
	}
	from, err := parseDate(fromRaw)
	if err != nil {
		return pgtype.Date{}, pgtype.Date{}, errors.New("from and to must be valid dates")
	}
	to, err := parseDate(toRaw)
	if err != nil {
		return pgtype.Date{}, pgtype.Date{}, errors.New("from and to must be valid dates")
	}
	if from.Time.After(to.Time) {
		return pgtype.Date{}, pgtype.Date{}, errors.New("from date must be before or equal to to date")
	}
	if inclusiveMonthSpan(from.Time, to.Time) > 6 {
		return pgtype.Date{}, pgtype.Date{}, errors.New("date range must not exceed 6 months")
	}
	return from, to, nil
}

func inclusiveMonthSpan(from, to time.Time) int {
	return (to.Year()-from.Year())*12 + int(to.Month()-from.Month()) + 1
}

func ensureExportTransactions(txns []db.Transaction) error {
	for _, t := range txns {
		if t.Kind != db.TxnKindSettlement {
			return nil
		}
	}
	return errors.New(noExportRowsMessage)
}

func exportTransactionRows(txns []db.Transaction, currency string) [][]string {
	rows := [][]string{{"id", "date", "section", "category", "amount", "currency", "kind"}}
	for _, t := range txns {
		if t.Kind == db.TxnKindSettlement {
			continue
		}
		rows = append(rows, []string{
			t.ID.String(),
			dateToString(t.TxnDate),
			string(t.Section),
			t.Category,
			fmt.Sprintf("%.2f", numToFloat(t.Amount)),
			currency,
			string(t.Kind),
		})
	}
	return rows
}
