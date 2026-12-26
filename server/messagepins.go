package main

import "database/sql"

// Unlike a private room pin or a later mark, a pin on a group post is
// shared. The order changes only when an item becomes pinned. Legacy pins
// have no order and are sorted by their message number.
const isMessagePin = "json_extract(body,'$.pin')=1 AND json_extract(body,'$.deleted') IS NULL"
const pinOrder = "coalesce(json_extract(body,'$.pinOrder'),0) DESC,seq DESC"

func initMessagePins(t *sql.Tx) {
	run(t, "CREATE INDEX IF NOT EXISTS message_pins ON messages(room,"+pinOrder+") WHERE "+isMessagePin)
}

// Only the count and a small excerpt travel with a room. A pinned comment
// always opens inside its own thread. Never add it to the history cursor.
func attachMessagePins(t *sql.Tx, rooms []D, viewer string) {
	list := rows(t, `WITH summaries AS (
    SELECT room,count(*) total,(
      SELECT seq FROM messages INDEXED BY message_pins WHERE room=p.room AND `+isMessagePin+` ORDER BY `+pinOrder+` LIMIT 1
    ) chosen
    FROM messages p INDEXED BY message_pins
    WHERE room IN (SELECT room FROM members WHERE uid=?) AND `+isMessagePin+`
    GROUP BY room
  )
  SELECT s.room,s.total,m.seq,json_extract(m.body,'$.thread') thread,
    substr(coalesce(nullif(json_extract(m.body,'$.text'),''),json_extract(m.body,'$.filename'),''),1,96) preview
  FROM summaries s JOIN messages m ON m.seq=s.chosen AND m.room=s.room`, viewer)
	if len(list) == 0 {
		return
	}
	byRoom := make(map[string]D, len(rooms))
	for _, room := range rooms {
		byRoom[room.s("id")] = room
	}
	for _, row := range list {
		if room := byRoom[row.s("room")]; room != nil {
			room["messagePin"] = D{"seq": row["seq"], "thread": row.i("thread"), "count": row["total"], "preview": row.s("preview")}
		}
	}
}

func setMessagePin(t *sql.Tx, mem, a D) D {
	need(mem.s("kind") != "group" || mem.s("role") == "admin", 403, "Закрепляет администратор")
	seq := threadSeq(a["seq"], false)
	row := one(t, "SELECT body FROM messages WHERE room=? AND seq=?", mem.s("room"), seq)
	need(len(row) != 0, 404, "Сообщение не найдено")
	m := parse(row.s("body"))
	need(!m.b("deleted"), 410, "Сообщение удалено")
	value := !m.b("pin")
	if raw, present := a["value"]; present {
		desired, valid := raw.(bool)
		need(valid, 400, "Выберите закрепление сообщения")
		if desired == m.b("pin") {
			return D{"ok": true, "same": true}
		}
		value = desired
	}
	rev := one(t, "UPDATE hub SET rev=rev+1 RETURNING rev").i("rev")
	if value {
		m["pin"] = true
		m["pinOrder"] = rev
	} else {
		delete(m, "pin")
		delete(m, "pinOrder")
	}
	run(t, "UPDATE messages SET rev=?,body=? WHERE seq=?", rev, js(m), seq)
	return D{"ok": true}
}
