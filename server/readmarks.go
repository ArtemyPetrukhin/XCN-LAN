package main

import "database/sql"

// Prior releases had one read cursor for everything. Capture that floor once,
// before any new main-channel acknowledgements can move it forward.
func initThreadReads(t *sql.Tx) {
	if one(t, "SELECT name FROM sqlite_master WHERE type='table' AND name='thread_reads'").s("name") != "" {
		return
	}
	run(t, `CREATE TABLE thread_reads(
 room TEXT NOT NULL,uid TEXT NOT NULL,root INTEGER NOT NULL,seen INTEGER NOT NULL,
 PRIMARY KEY(room,uid,root),
 FOREIGN KEY (room,uid) REFERENCES members(room,uid) ON DELETE CASCADE
 ) WITHOUT ROWID`)
	run(t, `INSERT INTO thread_reads(room,uid,root,seen)
 SELECT room,uid,0,seen FROM members WHERE seen>0`)
}

// Resolve the target from the stored message. A client cannot accidentally
// consume the parent timeline by omitting the thread field or using an old build.
func acknowledge(t *sql.Tx, mem D, seq int64, read bool) D {
	room, viewer := mem.s("room"), mem.s("uid")
	row := one(t, "SELECT seq,json_extract(body,'$.thread') root FROM messages WHERE room=? AND seq=?", room, seq)
	need(seq > 0 && row.i("seq") == seq, 400, "Неизвестное сообщение")
	changed := mem.i("got") < seq
	main := mem.i("seen")
	if root := row.i("root"); read && root != 0 {
		before := one(t, "SELECT max(seen) seen FROM thread_reads WHERE room=? AND uid=? AND root IN(0,?)", room, viewer, root).i("seen")
		if seq > before {
			run(t, `INSERT INTO thread_reads(room,uid,root,seen) VALUES(?,?,?,?)
        ON CONFLICT(room,uid,root) DO UPDATE SET seen=max(seen,excluded.seen)`, room, viewer, root, seq)
			changed = true
		}
	} else if read && main < seq {
		main = seq
		changed = true
	}
	if !changed {
		return D{"same": true}
	}
	if mem.i("got") < seq || main > mem.i("seen") {
		run(t, "UPDATE members SET seen=?,got=max(got,?) WHERE room=? AND uid=?", main, seq, room, viewer)
	}
	return D{"ok": true}
}

// Do not infer unread comments from sync's 60 most recent rows. One old
// mention can still be waiting when all the newer messages have been seen.
func attachReadState(t *sql.Tx, room D, viewer string) {
	id := room.s("id")
	if id == viewer && room.s("kind") == "saved" {
		// A saved copy belongs to the only member. It cannot have a
		// discussion, incoming read receipt or unread mention.
		room["unreadMain"], room["mentionsMain"] = 0, 0
		room["unread"], room["mentions"], room["discussions"] = 0, 0, D{}
		return
	}
	main := one(t, `SELECT count(*) unread, min(seq) first, max(seq) last,
   count(CASE WHEN EXISTS(SELECT 1 FROM json_each(body,'$.mentions') WHERE value=?) THEN 1 END) mentions,
   min(CASE WHEN EXISTS(SELECT 1 FROM json_each(body,'$.mentions') WHERE value=?) THEN seq END) mention
   FROM messages INDEXED BY main_messages WHERE room=? AND seq>? AND uid<>?
   AND json_extract(body,'$.thread') IS NULL AND json_extract(body,'$.deleted') IS NULL`, viewer, viewer, id, room.i("seen"), viewer)
	unread, mentions := main.i("unread"), main.i("mentions")
	room["unreadMain"], room["mentionsMain"] = unread, mentions
	if unread > 0 {
		room["firstUnread"], room["lastUnread"] = main.i("first"), main.i("last")
	}
	if mentions > 0 {
		room["firstMention"] = main.i("mention")
	}
	marks := map[string]D{}
	// Only the most advanced other reader is needed for the two-tick icon.
	for _, mark := range rows(t, `SELECT root,
     max(CASE WHEN uid=? THEN seen ELSE 0 END) seen,
     max(CASE WHEN uid<>? THEN seen ELSE 0 END) others
   FROM thread_reads WHERE room=? GROUP BY root`, viewer, viewer, id) {
		key := mark.s("root")
		delete(mark, "root")
		marks[key] = mark
	}
	floor := marks["0"].i("seen")
	// Visit each active parent once and seek directly to the first unread
	// comment in its range. Unary + avoids coercing the JSON index key.
	for _, pending := range rows(t, `SELECT p.seq root,
   count(*) count,min(m.seq) first,
   count(CASE WHEN EXISTS(SELECT 1 FROM json_each(m.body,'$.mentions') WHERE value=?) THEN 1 END) mentions,
   min(CASE WHEN EXISTS(SELECT 1 FROM json_each(m.body,'$.mentions') WHERE value=?) THEN m.seq END) mention
   FROM messages p INDEXED BY active_threads LEFT JOIN thread_reads r
   ON r.room=p.room AND r.uid=? AND r.root=p.seq
   CROSS JOIN messages m INDEXED BY thread_messages
   WHERE p.room=? AND json_extract(p.body,'$.comments')>0
     AND m.room=p.room AND json_extract(m.body,'$.thread') IS NOT NULL
     AND json_extract(m.body,'$.thread')=+p.seq
     AND m.seq>max(?,coalesce(r.seen,0)) AND m.uid<>? AND json_extract(m.body,'$.deleted') IS NULL
   GROUP BY p.seq`, viewer, viewer, viewer, id, floor, viewer) {
		key := pending.s("root")
		mark := marks[key]
		if mark == nil {
			mark = D{}
			marks[key] = mark
		}
		mark["count"] = pending.i("count")
		mark["first"] = pending.i("first")
		unread += pending.i("count")
		if n := pending.i("mentions"); n > 0 {
			mark["mention"] = pending.i("mention")
			mark["mentions"] = n
			mentions += n
		}
	}
	room["unread"], room["mentions"], room["discussions"] = unread, mentions, marks
}
