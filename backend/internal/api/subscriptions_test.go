package api

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestSubscriptionCalendar(t *testing.T) {
	for _, tc := range []struct{ now, today, due string }{
		{"2028-01-31T18:29:59Z", "2028-01-31", "2028-01-31"},
		{"2028-01-31T18:30:00Z", "2028-02-01", "2028-02-29"},
		{"2027-02-01T12:00:00Z", "2027-02-01", "2027-02-28"},
		{"2027-04-01T12:00:00Z", "2027-04-01", "2027-04-30"},
	} {
		now, _ := time.Parse(time.RFC3339, tc.now)
		today := subscriptionToday(now)
		if today.Format(time.DateOnly) != tc.today || dateToString(subscriptionDate(today, 31)) != tc.due {
			t.Errorf("incorrect date for %s", tc.now)
		}
	}
}

func TestSubscriptionScheduling(t *testing.T) {
	s, pool, token, uid := setupCategoryAPITest(t)
	ctx := context.Background()
	s.now = func() time.Time { return time.Date(2027, 12, 1, 0, 0, 0, 0, time.UTC) }
	const path = "/api/subscriptions"
	input := map[string]any{"name": " Music ", "kind": "credit", "amount": 99.95, "due_day": 31}
	rr := apiRequest(t, s, token, "POST", path, input)
	var sub subscriptionDTO
	if rr.Code != 201 || json.Unmarshal(rr.Body.Bytes(), &sub) != nil || sub.NextDue != "2027-12-31" || sub.Name != "Music" {
		t.Fatalf("create %d: %s", rr.Code, rr.Body)
	}
	item := path + "/" + sub.ID.String()
	if rr := apiRequest(t, s, token, "POST", path, input); rr.Code != 409 {
		t.Fatalf("duplicate: %d", rr.Code)
	}
	for _, method := range []string{"PUT", "DELETE"} {
		if rr := apiRequest(t, s, signedTestToken(t, uuid.New()), method, item, input); rr.Code != 404 {
			t.Fatalf("%s cross-user: %d", method, rr.Code)
		}
	}
	assertExpenses := func(want string) {
		t.Helper()
		var got string
		err := pool.QueryRow(ctx, `SELECT coalesce(string_agg(txn_date::text||':'||category||':'||amount||':'||kind, ',' ORDER BY txn_date),'')
		FROM transactions WHERE user_id=$1 AND section='flexible'`, uid).Scan(&got)
		if err != nil || got != want {
			t.Fatalf("expenses: %s, want %s (%v)", got, want, err)
		}
	}
	assertExpenses("")
	s.now = func() time.Time { return time.Date(2028, 3, 31, 0, 0, 0, 0, time.UTC) }
	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := s.postSubscriptions(ctx); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	const original = "2027-12-31:Music:99.95:credit,2028-01-31:Music:99.95:credit,2028-02-29:Music:99.95:credit,2028-03-31:Music:99.95:credit"
	assertExpenses(original)
	for _, filter := range []string{"month=2028-03", "year=2028"} {
		response := apiRequest(t, s, token, "GET", "/api/transactions?"+filter, nil)
		var txns []TransactionDTO
		if response.Code != 200 || json.Unmarshal(response.Body.Bytes(), &txns) != nil || len(txns) == 0 || txns[0].SubscriptionID != sub.ID.String() {
			t.Fatalf("missing linkage: %s", response.Body)
		}
	}
	input["amount"], input["kind"], input["due_day"] = 125, "cash", 1
	rr = apiRequest(t, s, token, "PUT", item, input)
	if rr.Code != 200 || json.Unmarshal(rr.Body.Bytes(), &sub) != nil || sub.NextDue != "2028-04-01" {
		t.Fatalf("edit: %d %s", rr.Code, rr.Body)
	}
	assertExpenses(original)
	s.now = func() time.Time { return time.Date(2028, 4, 1, 0, 0, 0, 0, time.UTC) }
	if err := s.postSubscriptions(ctx); err != nil {
		t.Fatal(err)
	}
	assertExpenses(original + ",2028-04-01:Music:125.00:cash")
	if _, err := pool.Exec(ctx, "DELETE FROM transactions WHERE txn_date='2028-04-01' AND user_id=$1", uid); err != nil {
		t.Fatal(err)
	}
	if rr := apiRequest(t, s, token, "DELETE", item, nil); rr.Code != 204 {
		t.Fatalf("stop: %s", rr.Body)
	}
	s.now = func() time.Time { return time.Date(2028, 5, 1, 0, 0, 0, 0, time.UTC) }
	if err := s.postSubscriptions(ctx); err != nil {
		t.Fatal(err)
	}
	assertExpenses(original)
}

func TestSubscriptionFrequencies(t *testing.T) {
	s, pool, token, uid := setupCategoryAPITest(t)
	ctx := context.Background()
	const path = "/api/subscriptions"
	now := time.Date(2028, 2, 29, 0, 0, 0, 0, time.UTC)
	s.now = func() time.Time { return now }
	save := func(method, url, frequency, date string, want int) subscriptionDTO {
		t.Helper()
		rr := apiRequest(t, s, token, method, url, map[string]any{
			"name": "Storage", "kind": "credit", "amount": 1200, "frequency": frequency, "next_due": date, "due_day": 14,
		})
		var sub subscriptionDTO
		if rr.Code != want || (want < 300 && json.Unmarshal(rr.Body.Bytes(), &sub) != nil) {
			t.Fatalf("%s %s: %d %s", frequency, date, rr.Code, rr.Body)
		}
		return sub
	}
	save("POST", path, "weekly", "2028-03-01", 400)
	for _, invalid := range []string{"", "2028-02-28", "2028-02-30", "01-01-2029"} {
		save("POST", path, "yearly", invalid, 400)
	}
	sub := save("POST", path, "yearly", "2028-02-29", 201)
	if sub.NextDue != "2029-02-28" || sub.DueDay != 29 || !sub.BilledThisMonth {
		t.Fatalf("yearly start: %+v", sub)
	}
	item := path + "/" + sub.ID.String()
	sub = save("PUT", item, "yearly", "2029-02-28", 200)
	if sub.DueDay != 29 {
		t.Fatal("editing clamped renewal lost leap-day anchor")
	}
	now = time.Date(2031, 2, 28, 0, 0, 0, 0, time.UTC)
	if err := s.postSubscriptions(ctx); err != nil {
		t.Fatal(err)
	}
	rr := apiRequest(t, s, token, "GET", path, nil)
	var list struct {
		Subscriptions []subscriptionDTO `json:"subscriptions"`
	}
	if json.Unmarshal(rr.Body.Bytes(), &list) != nil || len(list.Subscriptions) != 1 {
		t.Fatal(rr.Body)
	}
	got := list.Subscriptions[0]
	if got.Frequency != "yearly" || got.NextDue != "2032-02-29" || !got.BilledThisMonth {
		t.Fatalf("after catch-up: %+v", got)
	}
	var count, total int
	if err := pool.QueryRow(ctx, "SELECT count(*),sum(amount)::int FROM transactions WHERE user_id=$1", uid).Scan(&count, &total); err != nil || count != 4 || total != 4800 {
		t.Fatalf("yearly postings: count=%d total=%d err=%v", count, total, err)
	}
	save("PUT", item, "quarterly", "2031-02-28", 409)
	sub = save("PUT", item, "monthly", "", 200)
	if sub.NextDue != "2031-03-14" {
		t.Fatalf("switch after billing: %+v", sub)
	}
	sub = save("PUT", item, "quarterly", "2031-05-31", 200)
	if sub.NextDue != "2031-05-31" || !sub.BilledThisMonth {
		t.Fatalf("reschedule: %+v", sub)
	}
	now = time.Date(2031, 11, 30, 0, 0, 0, 0, time.UTC)
	if err := s.postSubscriptions(ctx); err != nil {
		t.Fatal(err)
	}
	sub = save("PUT", item, "quarterly", "2032-02-29", 200)
	if sub.DueDay != 31 {
		t.Fatalf("quarterly anchor: %+v", sub)
	}
	sub = save("PUT", item, "half_yearly", "2032-08-31", 200)
	if sub.Frequency != "half_yearly" {
		t.Fatal(sub)
	}
	now = time.Date(2033, 8, 31, 0, 0, 0, 0, time.UTC)
	if err := s.postSubscriptions(ctx); err != nil {
		t.Fatal(err)
	}
	var dates string
	err := pool.QueryRow(ctx, `SELECT string_agg(txn_date::text,',' ORDER BY txn_date) FROM transactions
		WHERE user_id=$1 AND txn_date>'2031-02-28'`, uid).Scan(&dates)
	if err != nil || dates != "2031-05-31,2031-08-31,2031-11-30,2032-08-31,2033-02-28,2033-08-31" {
		t.Fatalf("renewals: %s err=%v", dates, err)
	}
}

func TestSubscriptionTransition(t *testing.T) {
	s, pool, token, uid := setupCategoryAPITest(t)
	ctx := context.Background()
	s.now = func() time.Time { return time.Date(2027, 6, 15, 0, 0, 0, 0, time.UTC) }
	if _, err := pool.Exec(ctx, `INSERT INTO templates (user_id,section,label,position) VALUES
	($1,'essential','Rent',0), ($1,'flexible','Gym',0)`, uid); err != nil {
		t.Fatal(err)
	}
	rr := apiRequest(t, s, token, "POST", "/api/months/2027-06/open", nil)
	if rr.Code != 200 {
		t.Fatalf("open: %d %s", rr.Code, rr.Body)
	}
	rr = apiRequest(t, s, token, "GET", "/api/subscriptions", nil)
	var list struct {
		Suggestions []string `json:"suggestions"`
	}
	if rr.Code != 200 || json.Unmarshal(rr.Body.Bytes(), &list) != nil || fmt.Sprint(list.Suggestions) != "[Gym]" {
		t.Fatalf("suggestions: %s", rr.Body)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO transactions (user_id,section,category,amount,txn_date,kind) VALUES
	($1,'flexible','Gym',0,'2027-06-01','cash'), ($1,'flexible','Phone',50,'2027-06-02','credit')`, uid); err != nil {
		t.Fatal(err)
	}
	input := map[string]any{"name": "Gym", "kind": "credit", "amount": 50, "due_day": 4}
	for key, value := range map[string]any{"name": " ", "kind": "settlement", "amount": 0, "due_day": 32} {
		saved := input[key]
		input[key] = value
		if rr := apiRequest(t, s, token, "POST", "/api/subscriptions", input); rr.Code != 400 {
			t.Fatalf("%s: %d", key, rr.Code)
		}
		input[key] = saved
	}
	for _, name := range []string{"Gym", "Phone", "New"} {
		input["name"] = name
		rr := apiRequest(t, s, token, "POST", "/api/subscriptions", input)
		var sub subscriptionDTO
		if rr.Code != 201 || json.Unmarshal(rr.Body.Bytes(), &sub) != nil || sub.NextDue != "2027-07-04" {
			t.Fatalf("create: %d %s", rr.Code, rr.Body)
		}
	}
	var total, posted, rent int
	err := pool.QueryRow(ctx, `SELECT count(*),count(*) FILTER(WHERE amount=50 AND kind='credit'),
		count(*) FILTER(WHERE category='Rent') FROM transactions WHERE user_id=$1`, uid).Scan(&total, &posted, &rent)
	if err != nil || total != 4 || posted != 3 || rent != 1 {
		t.Fatalf("total %d posted %d rent %d err %v", total, posted, rent, err)
	}
}
