package main

import "database/sql"

// Delivery never marks the timeline or discussion as read. A room can
// disappear between the snapshot and this request. Ignore unavailable
// pairs without revealing which other rooms or messages exist.
func deliveries(t *sql.Tx, viewer string, request D) (D, audience) {
	input, ok := request["items"].(map[string]any)
	need(ok && len(input) > 0 && len(input) <= 128 && request["read"] == nil, 400, "Проверьте список доставленных сообщений")
	for room, raw := range input {
		need(room != "" && len(room) <= 96, 400, "Проверьте беседу")
		threadSeq(raw, false)
	}
	changed := rows(t, `UPDATE members AS recipient SET got=item.value
    FROM json_each(?) AS item JOIN messages AS msg ON msg.seq=item.value AND msg.room=item.key
    WHERE recipient.uid=? AND recipient.room=item.key AND recipient.got<item.value
    RETURNING room`, js(input), viewer)
	if len(changed) == 0 {
		return D{"same": true}, audience{}
	}
	rooms := make([]string, len(changed))
	for i, m := range changed {
		rooms[i] = m.s("room")
	}
	targets := audience{}
	for _, m := range rows(t, "SELECT DISTINCT uid FROM members WHERE room IN (SELECT value FROM json_each(?))", js(rooms)) {
		targets[m.s("uid")] = true
	}
	return D{"ok": true}, targets
}
