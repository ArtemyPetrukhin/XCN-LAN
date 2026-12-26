package main

import (
	"database/sql"
	"sort"
	"time"
)

// All message producers write UTC RFC3339Nano. Compare the whole-second
// prefix only. Lexicographic comparison of variable fractions with a suffix
// of 'Z' would otherwise put a midnight with no fraction *after* 00:00:00.5.
const messageClock = "substr(json_extract(body,'$.time'),1,19)"

func ensureMessageClock(t *sql.Tx) {
	run(t, "CREATE INDEX IF NOT EXISTS message_clock ON messages(room,"+messageClock+",seq) WHERE json_extract(body,'$.deleted') IS NULL")
}

// The client sends its local midnight instants in UTC seconds. Days need
// not last 24 hours. Keep the API independent of the host's time zone.
func dateBounds(a D) []string {
	calendar := a.s("op") == "calendar"
	raw, provided := a["dateRange"]
	if !provided && !calendar {
		return nil
	}
	const warning = "Проверьте диапазон дат"
	values, ok := raw.([]any)
	need(ok && (len(values) == 2 || calendar && len(values) >= 2 && len(values) <= 43), 400, warning)
	if calendar {
		_, before := a["before"]
		need(!before, 400, warning)
	}
	result := make([]string, len(values))
	var prior int64
	for i, value := range values {
		input, valid := value.(float64)
		need(valid && input >= 0 && input <= 253402300799 && float64(int64(input)) == input, 400, warning)
		instant := int64(input)
		if i > 0 {
			need(instant > prior && (!calendar || instant-prior <= 48*3600), 400, warning)
		}
		prior = instant
		result[i] = time.Unix(instant, 0).UTC().Format("2006-01-02T15:04:05")
	}
	return result
}

type calendarDay struct {
	Count int   `json:"count"`
	First int64 `json:"first"`
}

// Use the very same visibility, author and selection predicates as search.
// Stream one row at a time. A month without text or media filters does not
// have to decode messages or materialize a history of unbounded length.
func calendarPage(t *sql.Tx, where string, args []any, edges []string, filter, query string) D {
	days := make([]calendarDay, len(edges)-1)
	inspect := query != "" || filter == "media" || filter == "files" || filter == "audio" || filter == "links"
	columns := "SELECT seq," + messageClock
	if inspect {
		columns += ",body"
	}
	cursor, err := t.Query(columns+" FROM messages "+where, args...)
	must(err)
	defer cursor.Close()
	for cursor.Next() {
		var seq int64
		var at, body string
		if inspect {
			must(cursor.Scan(&seq, &at, &body))
			item := parse(body)
			if item["file"] != nil {
				item["mime"] = audioMIME(item.s("mime"), item.s("filename"), false)
			}
			if !searchMatches(item, filter, query) {
				continue
			}
		} else {
			must(cursor.Scan(&seq, &at))
		}
		i := sort.Search(len(edges), func(j int) bool { return edges[j] > at }) - 1
		if i < 0 || i >= len(days) {
			continue
		}
		day := &days[i]
		if day.Count == 0 || seq < day.First {
			day.First = seq
		}
		day.Count++
	}
	must(cursor.Err())
	return D{"days": days}
}
