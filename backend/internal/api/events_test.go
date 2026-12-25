package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
)

func eventRequest(t *testing.T, s *Server, token, method, path string, body any, version int64) *httptest.ResponseRecorder {
	t.Helper()
	var b bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&b).Encode(body); err != nil {
			t.Fatal(err)
		}
	}
	r := httptest.NewRequest(method, path, &b)
	r.Header.Set("Authorization", "Bearer "+token)
	r.Header.Set("Content-Type", "application/json")
	if version > 0 {
		r.Header.Set("If-Match", fmt.Sprintf("\"%d\"", version))
	}
	w := httptest.NewRecorder()
	s.Router().ServeHTTP(w, r)
	return w
}
func decodeEvent(t *testing.T, w *httptest.ResponseRecorder, code int) eventDTO {
	t.Helper()
	if w.Code != code {
		t.Fatalf("status %d want %d: %s", w.Code, code, w.Body.String())
	}
	var d eventDTO
	if err := json.Unmarshal(w.Body.Bytes(), &d); err != nil {
		t.Fatal(err)
	}
	return d
}
func eventPut(d eventDTO) map[string]any {
	items := []map[string]any{}
	if d.Items != nil {
		for _, i := range *d.Items {
			items = append(items, map[string]any{"id": i.ID, "name": i.Name, "expected_cost": i.ExpectedCost, "actual_cost": i.ActualCost, "date": i.Date})
		}
	}
	return map[string]any{"name": d.Name, "note": d.Note, "target_date": d.TargetDate, "status": d.Status, "suggestions_enabled": d.SuggestionsEnabled, "version": d.Version, "items": items}
}
func TestEventsCRUDLifecycleDuplicationAndDeletion(t *testing.T) {
	s, pool, token, uid := setupCategoryAPITest(t)
	defer pool.Close()
	ctx := context.Background()
	before := apiRequest(t, s, token, "GET", "/api/dashboard/monthly?month=2026-06", nil).Body.String()
	body := map[string]any{"name": "Service", "target_date": "2026-06-15", "items": []map[string]any{{"name": "Labour", "expected_cost": 3000}, {"name": "Parts", "expected_cost": 5000}}}
	d := decodeEvent(t, eventRequest(t, s, token, "POST", "/api/events", body, 0), 201)
	path := "/api/events/" + d.ID.String()
	if d.Version != 1 || d.Status != "planned" || !d.SuggestionsEnabled || d.Summary.ExpectedTotal != "8000.00" || !d.Summary.BudgetComplete || d.Summary.CanComplete {
		t.Fatal(d)
	}
	get := decodeEvent(t, eventRequest(t, s, token, "GET", path, nil, 0), 200)
	if len(*get.Items) != 2 {
		t.Fatal(get)
	}
	invalid := eventPut(d)
	invalid["status"] = "completed"
	if w := eventRequest(t, s, token, "PUT", path, invalid, 0); w.Code != 400 {
		t.Fatal(w.Code, w.Body.String())
	}
	update := eventPut(d)
	items := update["items"].([]map[string]any)
	items[0]["actual_cost"] = 3500
	items[1]["actual_cost"] = 0
	items[0]["date"], items[1]["date"] = "2026-06-14", "2026-05-31"
	update["items"] = []map[string]any{items[1], items[0]}
	update["status"] = "completed"
	d = decodeEvent(t, eventRequest(t, s, token, "PUT", path, update, 0), 200)
	if got := *d.Items; got[0].Date == nil || *got[0].Date != "2026-05-31" || got[1].Date == nil || *got[1].Date != "2026-06-14" {
		t.Fatalf("item dates not saved: %+v", got)
	}
	if d.Version != 2 || !d.Summary.CanComplete || (*d.Items)[0].ID != (*get.Items)[1].ID {
		t.Fatal(d)
	}
	if w := eventRequest(t, s, token, "PUT", path, update, 0); w.Code != 409 {
		t.Fatal("stale", w.Code)
	}
	invalid = eventPut(d)
	invalid["items"] = []any{}
	if w := eventRequest(t, s, token, "PUT", path, invalid, 0); w.Code != 400 {
		t.Fatal("empty completion", w.Code)
	}
	// All explicit statuses remain reversible; completed edits retain actuals.
	for _, status := range []string{"cancelled", "planned", "in_progress", "completed"} {
		update = eventPut(d)
		update["status"] = status
		d = decodeEvent(t, eventRequest(t, s, token, "PUT", path, update, 0), 200)
		if d.Status != status {
			t.Fatal(d.Status)
		}
	}
	copy := decodeEvent(t, eventRequest(t, s, token, "POST", path+"/duplicate", map[string]any{}, 0), 201)
	if copy.ID == d.ID || copy.Name != "Service (copy)" || copy.TargetDate != nil || copy.Status != "planned" || copy.Version != 1 || copy.Summary.MissingActualCount != 2 || (*copy.Items)[0].Date != nil || (*copy.Items)[0].ID == (*d.Items)[0].ID {
		t.Fatal(copy)
	}
	// Unknown child IDs are rejected without changing the aggregate/version.
	update = eventPut(d)
	update["items"].([]map[string]any)[0]["id"] = (*copy.Items)[0].ID
	if w := eventRequest(t, s, token, "PUT", path, update, 0); w.Code != 400 {
		t.Fatal(w.Code)
	}
	unchanged := decodeEvent(t, eventRequest(t, s, token, "GET", path, nil, 0), 200)
	if unchanged.Version != d.Version {
		t.Fatal("failed mutation changed version")
	}
	// Reopen and clear items atomically.
	update = eventPut(d)
	update["status"] = "planned"
	update["items"] = []any{}
	d = decodeEvent(t, eventRequest(t, s, token, "PUT", path, update, 0), 200)
	if d.Summary.ItemCount != 0 {
		t.Fatal(d)
	}
	if w := eventRequest(t, s, token, "DELETE", path, nil, d.Version-1); w.Code != 409 {
		t.Fatal(w.Code)
	}
	if w := eventRequest(t, s, token, "DELETE", path, nil, d.Version); w.Code != 204 {
		t.Fatal(w.Code, w.Body.String())
	}
	for _, method := range []string{"GET", "PUT", "DELETE"} {
		w := eventRequest(t, s, token, method, path, eventPut(d), d.Version)
		if w.Code != 404 {
			t.Fatal(method, w.Code, w.Body.String())
		}
	}
	if w := eventRequest(t, s, token, "POST", path+"/duplicate", map[string]any{}, 0); w.Code != 404 {
		t.Fatal(w.Code)
	}
	var deleted bool
	if err := pool.QueryRow(ctx, "SELECT deleted_at IS NOT NULL FROM events WHERE id=$1 AND user_id=$2", d.ID, uid).Scan(&deleted); err != nil || !deleted {
		t.Fatal(deleted, err)
	}
	// Delete the copy with its items still present: soft-delete must retain children.
	copyPath := "/api/events/" + copy.ID.String()
	if w := eventRequest(t, s, token, "DELETE", copyPath, nil, copy.Version); w.Code != 204 {
		t.Fatal(w.Code)
	}
	var count int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM event_items WHERE event_id=$1", copy.ID).Scan(&count); err != nil || count != 2 {
		t.Fatal(count, err)
	}
	after := apiRequest(t, s, token, "GET", "/api/dashboard/monthly?month=2026-06", nil).Body.String()
	if before != after {
		t.Fatal("events changed financial dashboard")
	}
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM transactions WHERE user_id=$1", uid).Scan(&count); err != nil || count != 0 {
		t.Fatal("event wrote transactions", count, err)
	}
}

func TestCompletedEventConversion(t *testing.T) {
	s, pool, token, uid := setupCategoryAPITest(t)
	defer pool.Close()
	ctx := context.Background()
	create := func(name, status string, items ...map[string]any) eventDTO {
		return decodeEvent(t, eventRequest(t, s, token, "POST", "/api/events", map[string]any{"name": name, "status": status, "target_date": "2026-01-01", "items": items}, 0), 201)
	}
	convert := func(d eventDTO) *httptest.ResponseRecorder {
		return eventRequest(t, s, token, "POST", "/api/events/"+d.ID.String()+"/convert-transaction", map[string]any{"version": d.Version}, 0)
	}
	count := func() (n int) {
		t.Helper()
		if err := pool.QueryRow(ctx, "SELECT count(*) FROM transactions WHERE user_id=$1", uid).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	max := json.Number("999999999999.99")
	trip := create("Goa trip", "completed",
		map[string]any{"name": "Flight", "actual_cost": max, "date": "2026-08-31"},
		map[string]any{"name": "Hotel", "actual_cost": max, "date": "2026-09-02"},
		map[string]any{"name": "Taxi", "actual_cost": 0, "date": "2026-09-03"},
	)
	got := decodeEvent(t, convert(trip), 200)
	if got.ConvertedAt == nil || got.ConvertedTransactionID != nil || *got.TargetDate != "2026-01-01" || got.Version != trip.Version+1 {
		t.Fatalf("conversion did not stamp event: %+v", got)
	}
	if items := *got.Items; items[0].TransactionID == nil || items[1].TransactionID == nil || items[2].TransactionID != nil {
		t.Fatalf("line links: %+v", items)
	}
	for i, want := range []string{"daily|cash|Goa trip: Flight|999999999999.99|2026-08-31", "daily|cash|Goa trip: Hotel|999999999999.99|2026-09-02"} {
		var row string
		if err := pool.QueryRow(ctx, "SELECT concat_ws('|',section,kind,category,amount,txn_date) FROM transactions WHERE id=$1", *(*got.Items)[i].TransactionID).Scan(&row); err != nil || row != want {
			t.Fatalf("got %q want %q: %v", row, want, err)
		}
	}
	if w := convert(got); w.Code != 409 || count() != 2 {
		t.Fatalf("repeat conversion status %d, transactions %d", w.Code, count())
	}
	var page eventPage
	if err := json.Unmarshal(eventRequest(t, s, token, "GET", "/api/events", nil, 0).Body.Bytes(), &page); err != nil || page.Events[0].ConvertedAt == nil {
		t.Fatalf("list does not show conversion: %+v %v", page, err)
	}

	if w := convert(create("Open", "in_progress", map[string]any{"name": "A", "actual_cost": 1, "date": "2026-09-01"})); w.Code != 400 {
		t.Fatalf("incomplete event status %d", w.Code)
	}
	if w := convert(create("Free", "completed", map[string]any{"name": "A", "actual_cost": 0, "date": "2026-09-01"})); w.Code != 400 {
		t.Fatalf("zero event status %d", w.Code)
	}
	// Lines saved before dates existed block conversion, and no line is added.
	old := create("Old", "completed", map[string]any{"name": "A", "actual_cost": 1, "date": "2026-09-01"}, map[string]any{"name": "B", "actual_cost": 1, "date": "2026-09-01"})
	if _, err := pool.Exec(ctx, "UPDATE event_items SET txn_date=NULL WHERE id=$1", (*old.Items)[1].ID); err != nil {
		t.Fatal(err)
	}
	if w := convert(old); w.Code != 400 || !strings.Contains(w.Body.String(), "B") || count() != 2 {
		t.Fatalf("undated status %d, transactions %d: %s", w.Code, count(), w.Body.String())
	}
}

func TestConvertedEventStaysInSync(t *testing.T) {
	s, pool, token, uid := setupCategoryAPITest(t)
	defer pool.Close()
	ctx := context.Background()
	line := func(name string, cost any, date any) map[string]any {
		return map[string]any{"name": name, "expected_cost": nil, "actual_cost": cost, "date": date}
	}
	d := decodeEvent(t, eventRequest(t, s, token, "POST", "/api/events", map[string]any{"name": "Goa", "status": "completed", "items": []any{
		line("Flight", 8000, "2026-08-31"), line("Hotel", 6000, "2026-09-02"), line("Taxi", 0, "2026-09-02"), line("Food", 500, "2026-09-03"),
	}}, 0), 201)
	path := "/api/events/" + d.ID.String()
	d = decodeEvent(t, eventRequest(t, s, token, "POST", path+"/convert-transaction", map[string]any{"version": d.Version}, 0), 200)
	put := func(edit func(body map[string]any, items []map[string]any)) {
		t.Helper()
		body := eventPut(d)
		edit(body, body["items"].([]map[string]any))
		d = decodeEvent(t, eventRequest(t, s, token, "PUT", path, body, 0), 200)
	}
	check := func(want ...string) {
		t.Helper()
		var got []string
		if err := pool.QueryRow(ctx, "SELECT array_agg(concat_ws('|',category,amount,txn_date) ORDER BY txn_date,category) FROM transactions WHERE user_id=$1", uid).Scan(&got); err != nil {
			t.Fatal(err)
		}
		if strings.Join(got, "\n") != strings.Join(want, "\n") {
			t.Fatalf("got %q\nwant %q", got, want)
		}
	}
	flight := *(*d.Items)[0].TransactionID
	var before, after time.Time
	if err := pool.QueryRow(ctx, "SELECT updated_at FROM transactions WHERE id=$1", flight).Scan(&before); err != nil {
		t.Fatal(err)
	}
	// Edit a line, clear one cost, fill a zero one, and add another.
	put(func(body map[string]any, items []map[string]any) {
		items[1]["name"], items[1]["actual_cost"], items[1]["date"] = "Resort", 6500, "2026-10-01"
		items[2]["actual_cost"] = 300
		items[3]["actual_cost"], items[3]["date"] = nil, nil
		body["status"] = "in_progress"
		body["items"] = append(items, line("Gifts", 200, "2026-10-02"))
	})
	check("Goa: Flight|8000.00|2026-08-31", "Goa: Taxi|300.00|2026-09-02", "Goa: Resort|6500.00|2026-10-01", "Goa: Gifts|200.00|2026-10-02")
	if err := pool.QueryRow(ctx, "SELECT updated_at FROM transactions WHERE id=$1", flight).Scan(&after); err != nil || !after.Equal(before) {
		t.Fatalf("unchanged transaction was touched: %v %v %v", before, after, err)
	}
	if items := *d.Items; items[3].TransactionID != nil || items[4].TransactionID == nil || *items[0].TransactionID != flight {
		t.Fatalf("links: %+v", items)
	}
	// Remove lines and rename the event.
	put(func(body map[string]any, items []map[string]any) {
		body["name"], body["items"] = "Goa trip", items[:2]
	})
	check("Goa trip: Flight|8000.00|2026-08-31", "Goa trip: Resort|6500.00|2026-10-01")

	// Locked in Transactions, and marked with the event it came from.
	for _, method := range []string{"PATCH", "DELETE"} {
		if w := apiRequest(t, s, token, method, "/api/transactions/"+flight, map[string]any{"amount": 1}); w.Code != 409 {
			t.Fatalf("%s status %d: %s", method, w.Code, w.Body.String())
		}
	}
	for _, query := range []string{"month=2026-08", "year=2026"} {
		if w := apiRequest(t, s, token, "GET", "/api/transactions?"+query, nil); !strings.Contains(w.Body.String(), `"event_id":"`+d.ID.String()+`"`) {
			t.Fatalf("%s has no event id: %s", query, w.Body.String())
		}
	}
	// Keeping the transactions when the event goes unlocks them.
	if w := eventRequest(t, s, token, "DELETE", path+"?delete_transaction=false", nil, d.Version); w.Code != 204 {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := apiRequest(t, s, token, "PATCH", "/api/transactions/"+flight, map[string]any{"amount": 1}); w.Code != 200 {
		t.Fatalf("kept transaction still locked: %d %s", w.Code, w.Body.String())
	}
}

func TestConvertedEventDeletionChoices(t *testing.T) {
	s, pool, token, uid := setupCategoryAPITest(t)
	defer pool.Close()
	ctx := context.Background()
	create := func(name string) eventDTO {
		item := func(n string) map[string]any {
			return map[string]any{"name": n, "actual_cost": 100, "date": "2026-09-08"}
		}
		return decodeEvent(t, eventRequest(t, s, token, "POST", "/api/events", map[string]any{"name": name, "status": "completed", "items": []map[string]any{item("A"), item("B")}}, 0), 201)
	}
	convert := func(d eventDTO) eventDTO {
		return decodeEvent(t, eventRequest(t, s, token, "POST", "/api/events/"+d.ID.String()+"/convert-transaction", map[string]any{"version": d.Version}, 0), 200)
	}
	remove := func(d eventDTO, query string, code, transactions int) {
		t.Helper()
		if w := eventRequest(t, s, token, "DELETE", "/api/events/"+d.ID.String()+query, nil, d.Version); w.Code != code {
			t.Fatalf("delete %q status %d: %s", query, w.Code, w.Body.String())
		}
		var n int
		if err := pool.QueryRow(ctx, "SELECT count(*) FROM transactions WHERE user_id=$1", uid).Scan(&n); err != nil || n != transactions {
			t.Fatalf("delete %q left %d transactions, want %d: %v", query, n, transactions, err)
		}
	}
	keep := convert(create("Keep"))
	remove(keep, "", 400, 2)
	remove(keep, "?delete_transaction=false", 204, 2)
	remove(convert(create("Delete all")), "?delete_transaction=true", 204, 2)

	// Events converted earlier have one transaction for the total.
	old := create("Old total")
	insertTxn(t, pool, uid, "daily", "Old total", 200, "2026-09-10", "cash")
	if _, err := pool.Exec(ctx, "UPDATE events SET converted_transaction_id=(SELECT id FROM transactions WHERE category='Old total') WHERE id=$1", old.ID); err != nil {
		t.Fatal(err)
	}
	if w := eventRequest(t, s, token, "POST", "/api/events/"+old.ID.String()+"/convert-transaction", map[string]any{"version": old.Version}, 0); w.Code != 409 {
		t.Fatalf("old conversion repeated: %d", w.Code)
	}
	remove(old, "", 400, 3)
	remove(old, "?delete_transaction=true", 204, 2)
}

func TestEventSuggestions(t *testing.T) {
	s, pool, token, uid := setupCategoryAPITest(t)
	defer pool.Close()
	s.now = func() time.Time { return time.Date(2026, 6, 15, 0, 0, 0, 0, time.UTC) }
	insertTxn(t, pool, uid, "income", "Salary", 10000, "2026-06-01", "cash")
	var deleted eventDTO
	tests := []struct {
		name, status    string
		date            any
		enabled         bool
		expected        any
		empty, eligible bool
	}{
		{"dated", "planned", "2026-06-30", true, 8000, false, true},
		{"old", "planned", "2026-05-01", true, 6000, false, true},
		{"undated", "planned", nil, true, 10000, false, true},
		{"free", "planned", nil, true, 0, false, true},
		{"too much", "planned", nil, true, 10000.01, false, false},
		{"future", "planned", "2026-07-01", true, 1, false, false},
		{"disabled", "planned", nil, false, 1, false, false},
		{"in progress", "in_progress", nil, true, 1, false, false},
		{"completed", "completed", nil, true, 1, false, false},
		{"cancelled", "cancelled", nil, true, 1, false, false},
		{"incomplete", "planned", nil, true, nil, false, false},
		{"empty", "planned", nil, true, nil, true, false},
		{"deleted", "planned", nil, true, 1, false, false},
	}
	want := map[string]bool{}
	for _, tc := range tests {
		items := []map[string]any{}
		if !tc.empty {
			items = append(items, map[string]any{"name": "Item", "expected_cost": tc.expected, "actual_cost": 500, "date": "2026-06-01"})
		}
		d := decodeEvent(t, eventRequest(t, s, token, "POST", "/api/events", map[string]any{"name": tc.name, "status": tc.status, "target_date": tc.date, "suggestions_enabled": tc.enabled, "items": items}, 0), 201)
		if tc.name == "deleted" {
			deleted = d
		}
		if tc.eligible {
			want[tc.name] = true
		}
	}
	if w := eventRequest(t, s, token, "DELETE", "/api/events/"+deleted.ID.String(), nil, deleted.Version); w.Code != 204 {
		t.Fatal(w.Code)
	}
	path := "/api/events/suggestions?month=2026-06&timezone=UTC"
	check := func(path string) eventSuggestionsResponse {
		t.Helper()
		w := eventRequest(t, s, token, "GET", path, nil, 0)
		if w.Code != 200 {
			t.Fatal(w.Code, w.Body.String())
		}
		var out eventSuggestionsResponse
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	out := check(path)
	if out.FreeMoney == nil || *out.FreeMoney != 10000 || len(out.Events) != len(want) {
		t.Fatalf("%+v", out)
	}
	for _, e := range out.Events {
		if !want[e.Name] {
			t.Fatal("unexpected", e.Name)
		}
	}
	if out.Events[0].Name != "old" || out.Events[1].Name != "dated" {
		t.Fatal("ordering", out.Events)
	}
	page := check(path + "&limit=1&offset=1")
	if len(page.Events) != 1 || page.Events[0].Name != "dated" || !page.HasMore {
		t.Fatal(page)
	}
	for _, month := range []string{"2026-05", "2026-07"} {
		o := check("/api/events/suggestions?month=" + month)
		if len(o.Events) != 0 || o.FreeMoney != nil {
			t.Fatal(o)
		}
	}
	// Zero / negative free money suppress every candidate, including free events.
	for _, budget := range []int{10000, 12000} {
		_, err := pool.Exec(context.Background(), `INSERT INTO monthly_budgets(user_id,month,budget_essential,budget_flexible,budget_daily) VALUES($1,'2026-06-01',$2,0,0) ON CONFLICT(user_id,month) DO UPDATE SET budget_essential=$2`, uid, budget)
		if err != nil {
			t.Fatal(err)
		}
		if o := check(path); len(o.Events) != 0 {
			t.Fatal(o)
		}
	}
}
func TestEventIsolationAndConcurrentWrites(t *testing.T) {
	s, pool, token, _ := setupCategoryAPITest(t)
	defer pool.Close()
	d := decodeEvent(t, eventRequest(t, s, token, "POST", "/api/events", map[string]any{"name": "Private"}, 0), 201)
	path := "/api/events/" + d.ID.String()
	other := signedTestToken(t, uuid.New())
	for _, method := range []string{"GET", "PUT", "DELETE"} {
		w := eventRequest(t, s, other, method, path, eventPut(d), 1)
		if w.Code != 404 {
			t.Fatal(method, w.Code, w.Body.String())
		}
	}
	if w := eventRequest(t, s, other, "POST", path+"/duplicate", map[string]any{}, 0); w.Code != 404 {
		t.Fatal(w.Code)
	}
	for _, path := range []string{"/api/events", "/api/events/suggestions?month=" + s.now().UTC().Format("2006-01")} {
		w := eventRequest(t, s, other, "GET", path, nil, 0)
		if w.Code != 200 || !strings.Contains(w.Body.String(), `"events":[]`) {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	payload := eventPut(d)
	data, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	router := s.Router()
	codes := make(chan int, 2)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			r := httptest.NewRequest("PUT", path, bytes.NewReader(data))
			r.Header.Set("Authorization", "Bearer "+token)
			w := httptest.NewRecorder()
			router.ServeHTTP(w, r)
			codes <- w.Code
		}()
	}
	close(start)
	wg.Wait()
	close(codes)
	counts := map[int]int{}
	for c := range codes {
		counts[c]++
	}
	if counts[200] != 1 || counts[409] != 1 {
		t.Fatal(counts)
	}
}
