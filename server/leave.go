package main

import "database/sql"

// An old confirmation must not remove a user who left and was added again.
// Keep a per-group roster generation, independent of profile edits, reads,
// and new messages. The triggers also cover membership changes during a
// rollback to an earlier helper that has no knowledge of leaveGroup.
func initGroupRosters(t *sql.Tx) {
	run(t, `CREATE TABLE IF NOT EXISTS group_rosters(
 roster_room TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL
 )`)
	for _, step := range []struct{ name, event, row, condition string }{
		{"add", "INSERT", "NEW", ""},
		{"remove", "DELETE", "OLD", ""},
		{"role", "UPDATE OF role", "NEW", " AND OLD.role IS NOT NEW.role"},
	} {
		room := step.row + ".room"
		run(t, `CREATE TRIGGER IF NOT EXISTS roster_`+step.name+` AFTER `+step.event+` ON members
   WHEN `+room+`!='general' AND EXISTS (SELECT 1 FROM rooms WHERE id=`+room+` AND kind='group')`+step.condition+`
   BEGIN
     INSERT INTO group_rosters(roster_room,revision) VALUES(`+room+`,1)
     ON CONFLICT(roster_room) DO UPDATE SET revision=revision+1;
   END`)
	}
}

// The actor can leave only as themselves. Elect a replacement only if
// necessary and commit it with the departure, in the calling transaction.
func leaveGroup(t *sql.Tx, mem, a D) D {
	r, u := mem.s("room"), mem.s("uid")
	need(mem.s("kind") == "group" && r != "general", 403, "Выйти можно только из созданной группы")
	ver, ok := a["rosterVersion"].(float64)
	need(ok && ver >= 0 && ver == float64(int64(ver)), 400, "Откройте список участников ещё раз")
	revision := one(t, "SELECT revision FROM group_rosters WHERE roster_room=?", r).i("revision")
	need(int64(ver) == revision, 409, "Состав группы изменился. Проверьте список участников.")
	next := ""
	if raw, present := a["successor"]; present {
		next, ok = raw.(string)
		need(ok, 400, "Выберите участника группы")
	}
	others := one(t, "SELECT count(*) AS n, sum(role='admin') AS admins FROM members WHERE room=? AND uid<>?", r, u)
	need(others.i("n") > 0, 409, "В группе остались только вы. Добавьте участника или перенесите её в архив.")
	if others.i("admins") == 0 {
		need(mem.s("role") == "admin", 403, "Передать права может только администратор")
		need(next != "" && next != u, 400, "Перед выходом выберите нового администратора")
		need(one(t, "SELECT role FROM members WHERE room=? AND uid=?", r, next).s("role") == "member", 409, "Нужен действующий участник группы")
		run(t, "UPDATE members SET role='admin' WHERE room=? AND uid=?", r, next)
	} else {
		need(next == "", 403, "В группе уже есть другой администратор")
	}
	run(t, "DELETE FROM members WHERE room=? AND uid=?", r, u)
	return D{"ok": true}
}
