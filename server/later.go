package main

import "database/sql"

// A private return point, independent from receipts and shared message pins.
// Keeping an empty row after clearing lets linked devices detect ABA changes.
// Erasure must still work when a workspace runs on a previous server version.
func initLater(t *sql.Tx) {
	run(t, `CREATE TABLE IF NOT EXISTS later_marks(
 room TEXT NOT NULL, uid TEXT NOT NULL, seq INTEGER REFERENCES messages(seq) ON DELETE SET NULL,
 version TEXT NOT NULL, PRIMARY KEY(room,uid),
 FOREIGN KEY(room,uid) REFERENCES members(room,uid) ON DELETE CASCADE
 );
 CREATE INDEX IF NOT EXISTS later_by_message ON later_marks(seq) WHERE seq IS NOT NULL;
 CREATE INDEX IF NOT EXISTS later_by_user ON later_marks(uid);
 CREATE TRIGGER IF NOT EXISTS clear_later AFTER UPDATE OF body ON messages
 WHEN json_extract(new.body,'$.deleted')=1
 BEGIN UPDATE later_marks SET seq=NULL,version=lower(hex(randomblob(12))) WHERE seq=new.seq; END;`)
}

// Fetch all of the caller's marks in one indexed query. A room never has to
// cache the original message to show an up-to-date preview of an older mark.
func attachLater(t *sql.Tx, rooms []D, viewer string) {
	marks := rows(t, `SELECT l.room,l.version,m.seq,m.uid,json_extract(m.body,'$.thread') thread,
 substr(coalesce(nullif(json_extract(m.body,'$.text'),''),json_extract(m.body,'$.filename'),''),1,80) preview
 FROM later_marks l LEFT JOIN messages m ON l.seq=m.seq AND m.room=l.room AND json_extract(m.body,'$.deleted') IS NULL
 WHERE l.uid=?`, viewer)
	if len(marks) == 0 {
		return
	}
	byRoom := make(map[string]D, len(rooms))
	for _, room := range rooms {
		byRoom[room.s("id")] = room
	}
	for _, mark := range marks {
		room := byRoom[mark.s("room")]
		if room == nil {
			continue
		}
		room["laterVersion"] = mark["version"]
		if mark.i("seq") > 0 {
			room["later"] = D{"seq": mark["seq"], "thread": mark.i("thread"), "uid": mark["uid"], "preview": mark.s("preview")}
		}
	}
}

func setLater(t *sql.Tx, mem, a D) D {
	need(mem.s("kind") != "saved", 400, "В Избранном есть подборки")
	room, uid := mem.s("room"), mem.s("uid")
	seq := threadSeq(a["seq"], true)
	version, ok := a["version"].(string)
	need(ok, 400, "Обновите чат")
	current := one(t, "SELECT seq,version FROM later_marks WHERE room=? AND uid=?", room, uid)
	if current.i("seq") == seq {
		return D{"ok": true, "same": true, "version": current.s("version")}
	}
	need(current.s("version") == version, 409, "Отметка изменилась на другом устройстве. Проверьте её в чате.")
	var value any
	if seq > 0 {
		item := one(t, "SELECT json_extract(body,'$.deleted') AS removed FROM messages WHERE room=? AND seq=?", room, seq)
		need(len(item) > 0, 404, "Сообщение не найдено")
		need(item.i("removed") == 0, 410, "Сообщение удалено")
		value = seq
	}
	next := id(12)
	run(t, `INSERT INTO later_marks(room,uid,seq,version) VALUES(?,?,?,?)
 ON CONFLICT(room,uid) DO UPDATE SET seq=excluded.seq,version=excluded.version`, room, uid, value, next)
	return D{"ok": true, "version": next}
}
