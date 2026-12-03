package database

import "testing"

func TestSQLSpanName(t *testing.T) {
	for stmt, want := range map[string]string{
		"-- name: GetUser :one\nSELECT 1":  "GetUser",
		"  UPDATE sms_suggestions SET x=1": "UPDATE",
		"":                                 "query",
	} {
		if got := SQLSpanName(stmt); got != want {
			t.Errorf("SQLSpanName(%q) = %q, want %q", stmt, got, want)
		}
	}
}
