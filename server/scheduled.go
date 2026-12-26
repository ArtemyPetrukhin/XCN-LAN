package main

import (
	"database/sql"
	"log"
	"strings"
	"time"
	"unicode/utf8"
)

// The queue belongs to the author, not a particular connection. Terminal
// receipts keep duplicate requests from resurrecting canceled messages.
// Only active rows hold content. The triggers also run on a legacy helper.
func initScheduled(t *sql.Tx) {
	run(t, `CREATE TABLE IF NOT EXISTS scheduled(
 uid TEXT NOT NULL REFERENCES users(id), cid TEXT NOT NULL, room TEXT NOT NULL,
 sendAt INTEGER NOT NULL, body TEXT, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
 version TEXT NOT NULL, original TEXT NOT NULL, recent TEXT NOT NULL,
 seq INTEGER, PRIMARY KEY(uid,cid));
 CREATE INDEX IF NOT EXISTS scheduled_due ON scheduled(sendAt) WHERE state='waiting';
 CREATE INDEX IF NOT EXISTS scheduled_author ON scheduled(uid,room,cid) WHERE body IS NOT NULL;
 CREATE INDEX IF NOT EXISTS scheduled_room ON scheduled(room) WHERE body IS NOT NULL;
 CREATE TRIGGER IF NOT EXISTS scheduled_leave AFTER DELETE ON members
 BEGIN UPDATE scheduled SET state='canceled',body=NULL,reason='',version=lower(hex(randomblob(12)))
 WHERE uid=old.uid AND room=old.room AND body IS NOT NULL; END;
 CREATE TRIGGER IF NOT EXISTS scheduled_parent AFTER UPDATE OF body ON messages
 WHEN json_extract(new.body,'$.deleted')=1 AND json_extract(old.body,'$.deleted') IS NULL
 BEGIN UPDATE scheduled SET state='paused',reason='source',version=lower(hex(randomblob(12)))
 WHERE room=new.room AND body IS NOT NULL AND
 (json_extract(body,'$.thread')=new.seq OR json_extract(body,'$.reply')=new.seq); END;`)
	// 1.3 and 1.4 snapshot writers use a plain connection (foreign keys off)
	// to erase all sessions in the copy. Live helpers explicitly enable FKs
	// even as they replace the host session. Pause inside the old writer:
	// the copy might acquire new devices on an old helper before we see it.
	run(t, `CREATE TRIGGER IF NOT EXISTS scheduled_snapshot AFTER DELETE ON devices
 WHEN NOT EXISTS (SELECT 1 FROM devices) AND (SELECT foreign_keys FROM pragma_foreign_keys)=0
 BEGIN `+pauseRestored+`; END;`)
	// Also recognize an unopened backup, including older copies without the trigger.
	if one(t, "SELECT 1 AS any FROM devices LIMIT 1").i("any") == 0 {
		run(t, pauseRestored)
	}
}

const pauseRestored = `UPDATE scheduled SET state='paused',reason='restored',version=lower(hex(randomblob(12)))
 WHERE state='waiting'`

// Keep sync lean. Other participants see neither a count nor pending content.
func attachScheduled(t *sql.Tx, rooms []D, uid string) {
	byRoom := map[string]D{}
	for _, item := range rows(t, `SELECT room,count(*) AS total,sum(state='paused') AS paused,
 min(CASE WHEN state='waiting' THEN sendAt END) AS next, group_concat(version,'') AS revisions
 FROM (SELECT room,version,state,sendAt FROM scheduled WHERE uid=? AND body IS NOT NULL ORDER BY room,cid) GROUP BY room`, uid) {
		byRoom[item.s("room")] = D{"count": item.i("total"), "paused": item.i("paused"), "next": item.i("next"), "version": hash(item.s("revisions"))[:24]}
	}
	if len(byRoom) == 0 {
		return
	}
	for _, r := range rooms {
		if value, ok := byRoom[r.s("id")]; ok {
			r["scheduled"] = value
		}
	}
}

func listScheduled(t *sql.Tx, uid, room string) D {
	list := rows(t, `SELECT cid,version,state,reason,sendAt,body FROM scheduled
 WHERE uid=? AND room=? AND body IS NOT NULL ORDER BY sendAt,cid`, uid, room)
	for _, item := range list {
		body := parse(item.s("body"))
		delete(item, "body")
		for _, key := range []string{"text", "thread", "reply", "quote", "silent"} {
			if v, ok := body[key]; ok {
				item[key] = v
			}
		}
	}
	return D{"items": list, "now": now(), "same": true}
}

func planDetails(t *sql.Tx, uid, room string, a, prior D) (D, int64) {
	text, ok := a["text"].(string)
	text = strings.TrimSpace(text)
	need(ok && text != "" && utf8.RuneCountInString(text) <= 12000, 400, "Введите от 1 до 12 000 символов")
	at := threadSeq(a["sendAt"], false)
	n := now()
	need(at > n && at <= n+366*86400, 400, "Выберите будущее время в пределах года")
	for _, k := range []string{"silent", "detach"} {
		if raw, exists := a[k]; exists {
			_, ok := raw.(bool)
			need(ok, 400, "Нужен переключатель")
		}
	}
	message := D{"text": text, "silent": a.b("silent")}
	source := a
	if prior != nil {
		source = prior
	}
	if !a.b("detach") {
		for _, k := range []string{"thread", "reply", "quoteText"} {
			if field, ok := source[k]; ok {
				message[k] = field
			}
		}
	}
	checked := D{}
	attachThread(t, message, checked, room, uid)
	if quote, exists := checked["quote"]; exists {
		need(prior == nil || prior["quote"] == quote, 409, "Цитата изменилась. Проверьте сообщение или отправьте его отдельно.")
		message["quote"] = quote
	}
	return message, at
}

func planReceipt(row D) D {
	receipt := D{"cid": row["cid"], "version": row["version"], "state": row["state"], "sendAt": row["sendAt"], "reason": row.s("reason")}
	if row.i("seq") > 0 {
		receipt["seq"] = row["seq"]
	}
	return receipt
}

func (s *Server) scheduledCommand(t *sql.Tx, a, mem D) D {
	uid, room, mode := mem.s("uid"), mem.s("room"), a.s("mode")
	need(room != uid && mem.s("kind") != "saved", 400, "Выберите беседу")
	if mode == "list" {
		return listScheduled(t, uid, room)
	}
	need(mode == "create" || mode == "edit" || mode == "cancel" || mode == "sendNow", 400, "Неизвестное действие")
	for k := range a {
		switch k {
		case "op", "room", "mode", "cid":
		case "version":
			need(mode != "create", 400, "Не нужна версия новой записи")
		case "text", "sendAt", "silent":
			need(mode == "create" || mode == "edit", 400, "Проверьте действие")
		case "detach":
			need(mode == "edit", 400, "Проверьте действие")
		case "thread", "reply", "quoteText":
			need(mode == "create", 400, "Нельзя заменить контекст сообщения")
		default:
			panic(Fault{400, "Запланировать можно только текст"})
		}
	}
	cid := a.s("cid")
	need(len(cid) >= 16 && len(cid) <= 80 && cid == a["cid"] && !strings.ContainsRune(cid, 0), 400, "Нужен ID сообщения")
	record := one(t, "SELECT * FROM scheduled WHERE uid=? AND cid=?", uid, cid)
	fingerprint := hash(js(a))
	if len(record) > 0 {
		need(record.s("room") == room, 409, "Конфликт ID")
		if record.s("recent") == fingerprint || record.s("original") == fingerprint {
			result := planReceipt(record)
			result["same"] = true
			return result
		}
	}
	if mode == "create" {
		need(len(record) == 0, 409, "Этот ID уже занят")
		need(one(t, "SELECT count(*) AS total FROM scheduled WHERE uid=? AND body IS NOT NULL", uid).i("total") < 100, 409, "Можно запланировать до 100 сообщений")
		message, at := planDetails(t, uid, room, a, nil)
		row := one(t, `INSERT INTO scheduled(uid,cid,room,sendAt,body,state,version,original,recent)
 VALUES(?,?,?,?,?,'waiting',?,?,?) RETURNING *`, uid, cid, room, at, js(message), id(12), fingerprint, fingerprint)
		return planReceipt(row)
	}
	need(len(record) > 0, 404, "Запись не найдена")
	need(record["body"] != nil, 410, "Сообщение уже отправлено или отменено")
	need(record["version"] == a["version"], 409, "Запись изменилась на другом устройстве. Обновите список.")
	switch mode {
	case "cancel":
		row := one(t, `UPDATE scheduled SET body=NULL,state='canceled',reason='',version=?,recent=? WHERE uid=? AND cid=? RETURNING *`, id(12), fingerprint, uid, cid)
		return planReceipt(row)
	case "edit":
		message, at := planDetails(t, uid, room, a, parse(record.s("body")))
		row := one(t, `UPDATE scheduled SET sendAt=?,body=?,state='waiting',reason='',version=?,recent=? WHERE uid=? AND cid=? RETURNING *`, at, js(message), id(12), fingerprint, uid, cid)
		return planReceipt(row)
	default:
		need(record.s("reason") != "source", 409, "Исходное сообщение недоступно. Измените запланированное.")
		return s.publishScheduled(t, record, fingerprint)
	}
}

// Publication, the ordinary message, mentions and its thread counter share
// one commit. On a bad or edited quotation, keep the user's words private.
func (s *Server) publishScheduled(t *sql.Tx, row D, recent string) (result D) {
	uid, room, cid := row.s("uid"), row.s("room"), row.s("cid")
	if one(t, "SELECT 1 AS allowed FROM members WHERE uid=? AND room=?", uid, room).i("allowed") == 0 {
		return planReceipt(one(t, `UPDATE scheduled SET state='canceled',body=NULL,reason='',version=?,recent=? WHERE uid=? AND cid=? RETURNING *`, id(12), recent, uid, cid))
	}
	run(t, "SAVEPOINT delivery")
	defer func() {
		if failure := recover(); failure != nil {
			if f, ok := failure.(Fault); !ok || f.Code < 400 || f.Code >= 500 {
				panic(failure)
			}
			run(t, "ROLLBACK TO delivery")
			run(t, "RELEASE delivery")
			result = planReceipt(one(t, `UPDATE scheduled SET state='paused',reason='source',version=?,recent=? WHERE uid=? AND cid=? RETURNING *`, id(12), recent, uid, cid))
		}
	}()
	body := parse(row.s("body"))
	note := D{"op": "send", "room": room, "cid": uuid(), "text": body["text"], "silent": body.b("silent")}
	for _, k := range []string{"thread", "reply", "quoteText"} {
		if field, ok := body[k]; ok {
			note[k] = field
		}
	}
	if body["quote"] != nil {
		// A whole-message reply must not silently acquire a different excerpt.
		current := D{}
		attachThread(t, note, current, room, uid)
		need(current["quote"] == body["quote"], 409, "Цитата изменилась")
	}
	receipt := s.command(t, note, D{"uid": uid})
	need(receipt.i("seq") > 0, 500, "Нет подтверждения")
	delivered := one(t, `UPDATE scheduled SET body=NULL,state='sent',reason='',version=?,recent=?,seq=? WHERE uid=? AND cid=? RETURNING *`, id(12), recent, receipt.i("seq"), uid, cid)
	run(t, "RELEASE delivery")
	return planReceipt(delivered)
}

// Recheck wall time on wake or a clock adjustment. Idle spaces have no
// timer. Never hold the space lock for an unbounded backlog after sleep.
func (s *Server) armScheduled() {
	if s.scheduleTimer != nil {
		s.scheduleTimer.Stop()
		s.scheduleTimer = nil
	}
	var at int64
	err := s.db.QueryRow("SELECT sendAt FROM scheduled WHERE state='waiting' ORDER BY sendAt LIMIT 1").Scan(&at)
	if err == sql.ErrNoRows {
		return
	}
	delay := min(15*time.Second, max(10*time.Millisecond, time.Until(time.Unix(at, 0))))
	if err != nil {
		delay = 15 * time.Second
		log.Print("Не удалось прочитать очередь сообщений")
	}
	s.wakeScheduled(delay)
}
func (s *Server) wakeScheduled(delay time.Duration) {
	var timer *time.Timer
	timer = time.AfterFunc(delay, func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if timer != s.scheduleTimer {
			return
		}
		targets, ok := s.deliverDue()
		if !ok {
			log.Print("Не удалось завершить отложенную отправку. Повтор через 10 секунд.")
			s.wakeScheduled(10 * time.Second)
			return
		}
		s.notifyChanges(targets)
		s.armScheduled()
	})
	s.scheduleTimer = timer
}
func (s *Server) stopScheduled() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.scheduleTimer != nil {
		s.scheduleTimer.Stop()
		s.scheduleTimer = nil
	}
}
func (s *Server) deliverDue() (targets audience, ok bool) {
	defer func() {
		if recover() != nil {
			targets = nil
			ok = false
		}
	}()
	t, err := s.db.Begin()
	must(err)
	defer t.Rollback()
	targets = audience{}
	due := rows(t, `SELECT * FROM scheduled WHERE state='waiting' AND sendAt<=? ORDER BY sendAt,rowid LIMIT 16`, now())
	for _, entry := range due {
		result := s.publishScheduled(t, entry, entry.s("recent"))
		for key := range changesFor(t, D{"op": "schedule", "room": entry["room"]}, result, entry.s("uid")) {
			targets[key] = true
		}
	}
	must(t.Commit())
	return targets, true
}
