package main

import (
	"database/sql"
	"slices"
)

// Message URLs name a workspace and a number, never a credential.
// Resolve a number only within the caller's current memberships. Return
// no text and share one not-found response for private or unknown numbers.
// This is a read, so it must not invalidate other clients' views.
func locateMessage(t *sql.Tx, viewer string, a D) D {
	seq := threadSeq(a["seq"], false)
	hit := one(t, `SELECT m.room,coalesce(json_extract(m.body,'$.thread'),0) AS thread,
      json_extract(m.body,'$.deleted') removed
      FROM messages m JOIN members participant ON m.room=participant.room AND participant.uid=?
      WHERE m.seq=? AND m.room<>?`, viewer, seq, viewer)
	need(hit.s("room") != "", 404, "Сообщение недоступно. Проверьте ссылку и участие в чате.")
	need(hit.i("removed") == 0, 410, "Сообщение удалено")
	return D{"same": true, "seq": seq, "room": hit["room"], "thread": hit.i("thread")}
}

// Return a bounded, chronological window in the target's own conversation.
// Never treat this sparse page as a continuation of sync or history.
func aroundMessage(t *sql.Tx, a D, room, viewer string) D {
	seq := threadSeq(a["seq"], false)
	center := unpack(rows(t, fields+"WHERE room=? AND seq=?", room, seq), viewer)
	need(len(center) == 1, 404, "Сообщение не найдено в этой беседе")
	need(!center[0].b("deleted"), 410, "Исходное сообщение удалено")
	parent := center[0].i("thread")
	const side = 20
	// Do not leak unrelated comments into the main timeline or show
	// comments from a different discussion on either side of the hit.
	neighbors := func(older bool) ([]D, bool) {
		sign, order := ">", "ASC"
		if older {
			sign, order = "<", "DESC"
		}
		where := fields + "WHERE room=? AND seq" + sign + "? AND json_extract(body,'$.deleted') IS NULL"
		args := []any{room, seq}
		if parent != 0 {
			where += " AND json_extract(body,'$.thread')=?"
			args = append(args, parent)
		} else {
			where += " AND json_extract(body,'$.thread') IS NULL"
		}
		list := rows(t, where+" ORDER BY seq "+order+" LIMIT ?", append(args, side+1)...)
		more := len(list) > side
		if more {
			list = list[:side]
		}
		if older {
			slices.Reverse(list)
		}
		return unpack(list, viewer), more
	}
	before, older := neighbors(true)
	after, newer := neighbors(false)
	result := D{"seq": seq, "thread": parent, "older": older, "newer": newer,
		"messages": append(append(before, center[0]), after...)}
	if parent != 0 {
		result["root"] = rootMessage(t, room, parent, viewer)
	}
	return result
}
