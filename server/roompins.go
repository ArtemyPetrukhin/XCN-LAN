package main

import "database/sql"

// A conversation pin belongs to a membership, independently of message
// pins and folder filters. Keep the old members schema writable on rollback.
func initRoomPins(t *sql.Tx) {
	run(t, `CREATE TABLE IF NOT EXISTS room_pins (
  room TEXT NOT NULL, uid TEXT NOT NULL, rank INTEGER NOT NULL,
  PRIMARY KEY (room,uid),
  FOREIGN KEY (room,uid) REFERENCES members(room,uid) ON DELETE CASCADE
 )`)
	run(t, "CREATE INDEX IF NOT EXISTS pins_by_user ON room_pins(uid,rank DESC)")
}

// Assign ranks in the account's own sequence. An ordinary repeat of "pin"
// must never put a chat above one pinned later on a linked device.
func setRoomPin(t *sql.Tx, mem, a D) D {
	need(mem.s("kind") != "saved", 400, "Избранное открывается отдельно")
	room, uid := mem.s("room"), mem.s("uid")
	old := one(t, "SELECT rank FROM room_pins WHERE room=? AND uid=?", room, uid).i("rank")
	same := D{"ok": true, "same": true, "pinRank": old}
	mode, _ := a["mode"].(string)
	switch mode {
	case "unpin":
		if old == 0 {
			return same
		}
		run(t, "DELETE FROM room_pins WHERE room=? AND uid=?", room, uid)
		return D{"ok": true, "pinRank": 0}
	case "pin":
		if old > 0 {
			return same
		}
	case "first":
		need(old > 0, 409, "Этот чат уже откреплён на другом устройстве")
	default:
		panic(Fault{400, "Выберите действие с закреплённым чатом"})
	}
	top := one(t, "SELECT coalesce(max(rank),0) AS n FROM room_pins WHERE uid=?", uid).i("n")
	if old > 0 && top == old {
		return same
	}
	run(t, `INSERT INTO room_pins(room,uid,rank) VALUES(?,?,?)
 ON CONFLICT(room,uid) DO UPDATE SET rank=excluded.rank`, room, uid, top+1)
	return D{"ok": true, "pinRank": top + 1}
}
