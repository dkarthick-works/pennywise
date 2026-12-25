package api

import "github.com/ledger/backend/internal/db"

// TransactionDTO mirrors the prototype's transaction shape so the frontend port
// is a straight pass-through.
type TransactionDTO struct {
	ID             string   `json:"id"`
	Section        string   `json:"section"`
	Category       string   `json:"category"`
	Amount         float64  `json:"amount"`
	Date           string   `json:"date"`
	Kind           string   `json:"kind"`
	SubscriptionID string   `json:"subscription_id,omitempty"`
	EventID        string   `json:"event_id,omitempty"` // read-only here: edited through this event
	Settles        []string `json:"settles,omitempty"`  // settlement rows: linked credit ids
	Settled        bool     `json:"settled"`            // credit rows: cleared by a settlement
}

func txnToDTO(t db.Transaction) TransactionDTO {
	return TransactionDTO{
		ID:       t.ID.String(),
		Section:  string(t.Section),
		Category: t.Category,
		Amount:   numToFloat(t.Amount),
		Date:     dateToString(t.TxnDate),
		Kind:     string(t.Kind),
	}
}

// TemplatesDTO holds the ordered template labels per templated section.
type TemplatesDTO struct {
	Essential []string `json:"essential"`
	Flexible  []string `json:"flexible"`
}

// SettingsDTO is the full settings payload consumed by the SPA.
// Income is no longer a static setting — it is derived from income-section transactions.
//
// CreditStatementDay and CreditSpendingThreshold are pointers without omitempty
// so an unconfigured value serializes as an explicit JSON null rather than being
// dropped (clients then see a single stable response shape).
type SettingsDTO struct {
	Currency                string       `json:"currency"`
	Theme                   string       `json:"theme"`
	Templates               TemplatesDTO `json:"templates"`
	CreditStatementDay      *int         `json:"credit_statement_day"`
	CreditSpendingThreshold *float64     `json:"credit_spending_threshold"`
}

func settingsToDTO(s db.UserSetting, tpl TemplatesDTO) SettingsDTO {
	var statementDay *int
	if s.CreditStatementDay != nil {
		d := int(*s.CreditStatementDay)
		statementDay = &d
	}
	var threshold *float64
	if s.CreditSpendingThreshold.Valid {
		v := numToFloat(s.CreditSpendingThreshold)
		threshold = &v
	}
	return SettingsDTO{
		Currency:                s.Currency,
		Theme:                   s.Theme,
		Templates:               tpl,
		CreditStatementDay:      statementDay,
		CreditSpendingThreshold: threshold,
	}
}

// MonthStateDTO is the bookkeeping state for one month.
type MonthStateDTO struct {
	Month  string `json:"month"`
	Closed bool   `json:"closed"`
	Seeded bool   `json:"seeded"`
}

// ProfileDTO is the editable account profile.
type ProfileDTO struct {
	UserID      string `json:"user_id"`
	Email       string `json:"email"`
	DisplayName string `json:"display_name"`
	IsAdmin     bool   `json:"is_admin"`
}

// AdminUserDTO is one user's account summary. It deliberately carries no
// amounts, categories, or individual transactions.
type AdminUserDTO struct {
	UserID           string `json:"user_id"`
	Email            string `json:"email"`
	DisplayName      string `json:"display_name"`
	JoinedAt         string `json:"joined_at"`
	TransactionCount int64  `json:"transaction_count"`
}

// AdminUsersDTO is one page of users plus totals across all users.
type AdminUsersDTO struct {
	Users             []AdminUserDTO `json:"users"`
	TotalUsers        int64          `json:"total_users"`
	TotalTransactions int64          `json:"total_transactions"`
	Limit             int32          `json:"limit"`
	Offset            int32          `json:"offset"`
}

type MonthEssentialTotalDTO struct {
	Month  string  `json:"month"`
	Amount float64 `json:"amount"`
}

type EmergencyFundTierDTO struct {
	Multiplier int     `json:"multiplier"`
	Amount     float64 `json:"amount"`
}

type EmergencyFundTiersDTO struct {
	Bare    EmergencyFundTierDTO `json:"bare"`
	Comfort EmergencyFundTierDTO `json:"comfort"`
	Luxury  EmergencyFundTierDTO `json:"luxury"`
}

type InsightsDTO struct {
	SeedAmount     float64                  `json:"seed_amount"`
	SeedMonth      string                   `json:"seed_month"`
	LookbackMonths []string                 `json:"lookback_months"`
	MonthlyTotals  []MonthEssentialTotalDTO `json:"monthly_totals"`
	EmergencyFund  EmergencyFundTiersDTO    `json:"emergency_fund"`
}
