// ─── Core domain types — mirror the Go API JSON exactly ───────────────────

export type Section = "essential" | "flexible" | "daily" | "income";
export type TxnKind = "cash" | "credit" | "settlement";

export interface Transaction {
  id: string;
  section: Section;
  category: string;
  amount: number;
  date: string;      // YYYY-MM-DD
  kind: TxnKind;
  subscription_id?: string; // monthly rows posted by a subscription
  event_id?: string; // read-only row, edited through this event
  settles?: string[]; // settlement rows: linked credit ids
  settled?: boolean;  // credit rows: cleared by a settlement
}

export interface TransactionSearchResponse {
  items: Transaction[];
  next_cursor: string | null;
  has_more: boolean;
}

export interface ImportRowPayload {
  date: string;
  section: Section;
  category: string;
  amount: number;
  kind: TxnKind;
}

export interface ImportResult {
  imported: number;
  months: string[];
}

export interface ImportValidationError {
  error: string;
  rows?: { index: number; fields: Record<string, string> }[];
}

export type TransactionParseIssueField =
  | "section"
  | "category"
  | "amount"
  | "date"
  | "kind"
  | "transaction";

export interface TransactionParseIssue {
  field: TransactionParseIssueField | string;
  code: string;
  message: string;
}

export interface TransactionPreview {
  ready: boolean;
  section: Section | null;
  category: string | null;
  amount: number | null;
  date: string | null;
  kind: TxnKind | null;
  issues: TransactionParseIssue[];
}

export interface ParseTransactionsRequest {
  text: string;
  reference_date: string;
}

export interface ParseTransactionsResponse {
  transactions: TransactionPreview[];
}

// ─── Settings / templates ─────────────────────────────────────────────────

export interface Budgets {
  essential: number;
  flexible: number;
  daily: number;
}

export interface MonthlyBudget extends Budgets {
  month: string;
}

export interface Templates {
  essential: string[];
  flexible: string[];
}

export interface Settings {
  currency: string;
  theme: string;
  templates: Templates;
  // Statement closing day (1..31), or null when the credit billing cycle is
  // not configured. Explicit null, never omitted.
  credit_statement_day: number | null;
  // Per-period credit spending threshold (rupees, up to two decimals), or null
  // when disabled. Explicit null, never omitted.
  credit_spending_threshold: number | null;
}

// ─── Month state ──────────────────────────────────────────────────────────

export interface MonthState {
  month: string; // YYYY-MM
  closed: boolean;
  seeded: boolean;
}

export interface OpenMonthResponse extends MonthState {
  transactions: Transaction[];
}

// ─── Auth ─────────────────────────────────────────────────────────────────

export interface Profile {
  user_id: string;
  email: string;
  display_name: string;
  is_admin: boolean;
}

export interface AdminUser {
  user_id: string;
  email: string;
  display_name: string;
  joined_at: string;
  transaction_count: number;
}

export interface AdminUsersResponse {
  users: AdminUser[];
  total_users: number;
  total_transactions: number;
  limit: number;
  offset: number;
}

export interface LoginRequest  { email: string; password: string; }
export interface SignupRequest { email: string; password: string; }
export interface TokenResponse { access_token: string; }
export interface ForgotPasswordRequest { email: string; }

// ─── Insights ─────────────────────────────────────────────────────────────

export interface MonthEssentialTotal {
  month: string;
  amount: number;
}

export interface EmergencyFundTier {
  multiplier: number;
  amount: number;
}

export interface EmergencyFundTiers {
  bare: EmergencyFundTier;
  comfort: EmergencyFundTier;
  luxury: EmergencyFundTier;
}

export interface Insights {
  seed_amount: number;
  seed_month: string;
  lookback_months: string[];
  monthly_totals: MonthEssentialTotal[];
  emergency_fund: EmergencyFundTiers;
}

// ─── Dashboard ─────────────────────────────────────────────────────────────

export interface DashboardMonthly {
  month: string;
  income: number;
  cash_spending: number;
  remaining_balance: number;
  free_money: number;
  bare_minimum_remaining: number;
  subscriptions_budget_remaining: number;
  daily_budget_remaining: number;
  cash_flow: number;
  monthly_cost: number;
  net_saved: number;
  savings_rate: number;
  monthly_difference: number;
  outstanding_credits_count: number;
  outstanding_credits_total: number;
}

// ─── Credit usage (calendar month + statement cycle) ────────────────────────

export interface CreditUsageBucket {
  from: string; // YYYY-MM-DD inclusive
  to: string;   // YYYY-MM-DD inclusive
  total: number;
  count: number;
}

export interface CreditBillingCycleBucket extends CreditUsageBucket {
  statement_day: number;
}

export interface CreditUsageSummary {
  month: string;
  calendar_month: CreditUsageBucket;
  billing_cycle: CreditBillingCycleBucket | null;
}

export type CreditTransactionView = "calendar" | "billing";

export interface CreditTransactionsResponse {
  month: string;
  view: CreditTransactionView;
  from: string;
  to: string;
  total: number;
  count: number;
  transactions: Transaction[];
}

export interface CategoryGroupSpend {
  group_id: string;
  group_name: string;
  total: number;
}

export interface CategoryGroupTransactions {
  group_id: string;
  group_name: string;
  month: string;
  total: number;
  transactions: Transaction[];
}

export interface MonthlyCostHistoryBucket {
  month: string;
  total: number;
}

export interface GroupSpendHistoryMapping {
  id: string;
  category: string;
}

export interface GroupCategoryContribution {
  category: string;
  total: number;
  transaction_count: number;
}

export interface GroupSpendHistoryBucket {
  month: string;
  total: number;
  transaction_count: number;
  average_transaction: number | null;
  median_transaction: number | null;
  largest_transaction: number | null;
  categories: GroupCategoryContribution[];
}

export interface GroupSpendHistoryGroup {
  group_id: string;
  group_name: string;
  mappings: GroupSpendHistoryMapping[];
  buckets: GroupSpendHistoryBucket[];
}

export interface GroupSpendHistoryResponse {
  from: string;
  to: string;
  months: number;
  monthly_costs: MonthlyCostHistoryBucket[];
  groups: GroupSpendHistoryGroup[];
}

// ─── Category grouping ──────────────────────────────────────────────────────

export interface CategoryMappingBrief {
  id: string;
  raw_category: string;
}

export interface CategoryGroup {
  id: string;
  name: string;
  mappings: CategoryMappingBrief[];
}

export interface CategoryMapping {
  id: string;
  raw_category: string;
  group_id: string;
  group_name?: string;
}

// ─── Transaction name suggestions ─────────────────────────────────────────

/** All ledger sections learn/suggest names (backend already supports all four). */
export type TransactionNameSuggestionSection = Section;

export interface TransactionNameSuggestion {
  name: string;
}

export interface TransactionNameSuggestionsResponse {
  items: TransactionNameSuggestion[];
}

// ─── Lent tracking ─────────────────────────────────────────────────────────

export type LentStatus = "open" | "settled";
export type LentListStatus = "open" | "settled" | "all";

export interface Lent {
  id: string;
  counterparty: string;
  amount: number;
  lent_on: string;
  due_on: string | null;
  note: string;
  repaid_total: number;
  outstanding: number;
  status: LentStatus;
  repayments?: LentRepayment[]; // only present on GET /:id
}

export interface LentRepayment {
  id: string;
  lent_id: string;
  amount: number;
  repaid_on: string;
  note: string;
}

export interface LentInput {
  counterparty: string;
  amount: number;
  lent_on: string;
  due_on?: string | null;
  note: string;
}

export interface RepaymentInput {
  amount: number;
  repaid_on: string;
  note: string;
}

export interface LentTransferRepayment {
  source_id: string;
  amount: string;
  repaid_on: string;
  note: string;
}

export interface LentTransferLent {
  source_id: string;
  counterparty: string;
  amount: string;
  lent_on: string;
  due_on: string | null;
  note: string;
  repayments: LentTransferRepayment[];
}

export interface LentTransferArchive {
  type: "pennywise-lents";
  version: 1;
  exported_at: string;
  lents: LentTransferLent[];
}

export interface LentTransferImportResult {
  imported_lents: number;
  imported_repayments: number;
}

// ─── Chit transfer archive ─────────────────────────────────────────────────

export interface ChitTransferInstallment {
  paid_on: string;
  amount: number;
  note: string;
}

export interface ChitTransferChit {
  name: string;
  organizer: string;
  chit_value: number;
  expected_monthly: number;
  total_installments: number;
  start_month: string;
  installments: ChitTransferInstallment[];
}

export interface ChitTransferArchive {
  format: "pennywise-chits";
  version: 1;
  chits: ChitTransferChit[];
}

export interface ChitTransferImportResult {
  imported_chits: number;
  imported_installments: number;
}

// ─── Chit funds (isolated from ledger transactions) ───────────────────────

export type ChitStatus = "active" | "completed";

export interface ChitSummary {
  id: string;
  name: string;
  organizer: string;
  chit_value: number;
  expected_monthly: number;
  total_installments: number;
  start_month: string; // YYYY-MM-01
  installment_count: number;
  total_paid: number;
  status: ChitStatus;
}

export interface ChitInstallment {
  id: string;
  paid_on: string;
  amount: number;
  note: string;
  created_at?: string;
}

export interface ChitDetail extends ChitSummary {
  installments: ChitInstallment[];
}

/** Complete-object body for create/update. start_month is YYYY-MM-01. */
export interface ChitInput {
  name: string;
  organizer: string;
  chit_value: number;
  expected_monthly: number;
  total_installments: number;
  start_month: string;
}

export interface ChitInstallmentInput {
  paid_on: string;
  amount: number;
  note: string;
}

// ─── Reserves (isolated allocation ledger) ────────────────────────────────

export interface Reserve {
  id: string;
  name: string;
  is_general: boolean;
  archived: boolean;
  balance: number;
}

export interface ReserveInput {
  name: string;
}

export type ReserveOperationType =
  | "deposit"
  | "reserve_spend"
  | "move_to_income"
  | "funded_expense"
  | "transfer";

export type ReserveEntryDirection = "deposit" | "withdrawal";

export interface ReserveEntry {
  id: string;
  reserve_id: string;
  reserve_name: string;
  direction: ReserveEntryDirection;
  amount: number;
}

export interface ReserveOperation {
  id: string;
  operation_type: ReserveOperationType;
  date: string;
  description: string;
  note: string;
  total: number;
  entries: ReserveEntry[];
  created_at: string;
  updated_at: string;
  editable: boolean;
  deletable: boolean;
}

export interface ReserveAllocationInput {
  reserve_id: string;
  amount: number;
}

export interface ReserveDepositInput {
  description: string;
  date: string;
  note: string;
  allocations: ReserveAllocationInput[];
}

export interface ReserveSpendingInput {
  reserve_id: string;
  amount: number;
  date: string;
  description: string;
  note: string;
}

export interface ReserveTransferInput {
  from_reserve_id: string;
  to_reserve_id: string;
  amount: number;
  date: string;
  note: string;
}

export interface ReserveIncomeTransferInput {
  reserve_id: string;
  amount: number;
  date: string;
  description: string;
  note: string;
}

export interface FundedExpenseInput {
  reserve_id: string;
  amount: number;
  date: string;
  section: "essential" | "flexible" | "daily";
  category: string;
  note: string;
}

interface IncomeActivityBase {
  description: string;
  amount: number;
  date: string;
  allocations: ReserveEntry[];
  created_at: string;
}

export interface NormalIncomeActivityItem extends IncomeActivityBase {
  source: "normal_transaction";
  nature: "normal_income";
  counts_as_income: true;
  transaction_id: string;
  reserve_operation_id: null;
  reserve_name: null;
}

export interface FromReserveIncomeActivityItem extends IncomeActivityBase {
  source: "normal_transaction";
  nature: "from_reserve";
  counts_as_income: true;
  transaction_id: string;
  reserve_operation_id: string;
  reserve_name: string | null;
}

export interface SentToReservesActivityItem extends IncomeActivityBase {
  source: "reserve_deposit";
  nature: "sent_to_reserves";
  counts_as_income: false;
  transaction_id: null;
  reserve_operation_id: string;
  reserve_name: null;
}

export type IncomeActivityItem =
  | NormalIncomeActivityItem
  | FromReserveIncomeActivityItem
  | SentToReservesActivityItem;
