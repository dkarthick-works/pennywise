package api

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/ledger/backend/internal/db"
)

type CategoryGroupTransactionsDTO struct {
	GroupID      string           `json:"group_id"`
	GroupName    string           `json:"group_name"`
	Month        string           `json:"month"`
	Total        float64          `json:"total"`
	Transactions []TransactionDTO `json:"transactions"`
}

func (s *Server) handleGetCategoryGroupTransactions(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, "invalid id")
		return
	}

	month := r.URL.Query().Get("month")
	if !monthRe.MatchString(month) {
		writeErr(w, http.StatusBadRequest, "month must be YYYY-MM")
		return
	}
	fromDate, toDate, err := monthDateRange(month)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "month must be YYYY-MM")
		return
	}

	rows, err := s.q.GetCategoryGroupTransactionsForMonth(r.Context(), db.GetCategoryGroupTransactionsForMonthParams{
		UserID:   userID(r),
		FromDate: fromDate,
		ToDate:   toDate,
		GroupID:  id,
	})
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "could not load category group transactions")
		return
	}
	if len(rows) == 0 {
		writeErr(w, http.StatusNotFound, "category group not found")
		return
	}

	out := make([]TransactionDTO, 0, len(rows))
	for _, row := range rows {
		if !row.TransactionID.Valid {
			continue // The left join returned the group without a matching transaction.
		}
		out = append(out, txnToDTO(db.Transaction{
			ID:       uuid.UUID(row.TransactionID.Bytes),
			Section:  *row.Section,
			Category: *row.Category,
			Amount:   row.Amount,
			TxnDate:  row.TxnDate,
			Kind:     *row.Kind,
		}))
	}
	writeJSON(w, http.StatusOK, CategoryGroupTransactionsDTO{
		GroupID:      rows[0].GroupID.String(),
		GroupName:    rows[0].GroupName,
		Month:        month,
		Total:        numToFloat(rows[0].Total),
		Transactions: out,
	})
}
