package main

import "database/sql"

// One immutable count snapshot per owner. The server serializes sync with
// changes to messages. Other chats, reads and typing must not require a scan
// of the owner's private archive.
type savedCountSnapshot struct {
	revision  int64
	selection string
	value     D
}

const savedGroup = "coalesce(json_extract(body,'$.collection'),'')"
const savedActive = "room=uid AND json_extract(body,'$.deleted') IS NULL"

func initSavedCounts(t *sql.Tx) {
	run(t, "CREATE INDEX IF NOT EXISTS saved_change ON messages(room,rev DESC) WHERE room=uid")
	run(t, "CREATE INDEX IF NOT EXISTS saved_group ON messages(room,"+savedGroup+") WHERE "+savedActive)
}

func (s *Server) savedCounts(t *sql.Tx, viewer string, settings D) D {
	revision := one(t, "SELECT rev FROM messages WHERE room=? AND room=uid ORDER BY rev DESC LIMIT 1", viewer).i("rev")
	selection := js(settings["collections"])
	if prior, ok := s.savedTotals[viewer]; ok && prior.revision == revision && prior.selection == selection {
		return prior.value
	}
	byName := map[string]int64{}
	names, _ := settings["collections"].([]any)
	for _, key := range names {
		if name, valid := key.(string); valid && name != "" && len(name) <= 200 {
			byName[name] = 0
		}
	}
	// Ignore legacy, unlisted names in the breakdown, but always include
	// their notes in "All". This bounds the result to the user's collections.
	var total int64
	result, err := t.Query("SELECT "+savedGroup+", count(*) FROM messages INDEXED BY saved_group WHERE room=? AND "+savedActive+" GROUP BY "+savedGroup, viewer)
	must(err)
	defer result.Close()
	for result.Next() {
		var group string
		var count int64
		must(result.Scan(&group, &count))
		total += count
		if _, ok := byName[group]; ok {
			byName[group] = count
		}
	}
	must(result.Err())
	value := D{"total": total, "byName": byName}
	if s.savedTotals == nil {
		s.savedTotals = make(map[string]savedCountSnapshot)
	}
	s.savedTotals[viewer] = savedCountSnapshot{revision, selection, value}
	return value
}
