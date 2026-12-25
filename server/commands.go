package main

import (
	"database/sql"
	"encoding/json"
	"slices"
	"strconv"
	"strings"
	"time"
)

func unpack(list []D, viewer string) []D {
	for _, m := range list {
		for k, v := range parse(m.s("body")) {
			m[k] = v
		}
		delete(m, "body")
		if m["file"] != nil {
			m["mime"] = audioMIME(m.s("mime"), m.s("filename"), false)
		}
		projectPoll(m, viewer)
		if m["thread"] == nil && m["comments"] == nil {
			m["comments"] = 0
		}
	}
	return list
}

const fields = "SELECT seq,room,uid,cid,body FROM messages "

var stickerLabels = loadStickerLabels()

func loadStickerLabels() map[string]string {
	data, err := assets.ReadFile("site/sticker-packs.json")
	must(err)
	var packs []struct {
		ID     string   `json:"id"`
		Labels []string `json:"labels"`
	}
	must(json.Unmarshal(data, &packs))
	labels := make(map[string]string)
	for _, pack := range packs {
		for i, label := range pack.Labels {
			labels[pack.ID+"-"+strconv.Itoa(i+1)] = label
		}
	}
	return labels
}

func (s *Server) command(t *sql.Tx, a, d D) D {
	op, u, r, n := a.s("op"), d.s("uid"), a.s("room"), a.i("seq")
	ok := D{"ok": true}
	switch op {
	case "approve", "deny":
		for _, q := range s.pending {
			if q.Target == u && q.ID == a.s("id") && q.Exp >= now() && q.Status == "" {
				if q.Assisted {
					need(u == s.owner && d.i("host") == 1, 403, "Откройте приложение на Mac организатора")
					if op == "approve" && !strings.EqualFold(a.s("code"), q.Code) {
						q.Failures++
						if q.Failures >= 3 {
							q.Status = "no"
							s.invalidate()
						}
						panic(Fault{403, "Код не совпал. После трёх попыток заявка отклоняется."})
					}
				}
				q.Status = "no"
				if op == "approve" {
					q.Status = "yes"
				}
				return ok
			}
		}
		panic(Fault{410, "Заявка истекла"})
	case "recovery":
		need(u != s.owner, 403, "Профиль организатора восстанавливается на Mac")
		secret := id(16)
		run(t, "INSERT INTO recovery(uid,digest) VALUES(?,?) ON CONFLICT(uid) DO UPDATE SET digest=excluded.digest", u, hash(secret))
		return D{"recovery": secret}
	case "logout":
		run(t, "DELETE FROM devices WHERE id=?", d["id"])
		return ok
	case "revoke":
		cond := " AND uid=?"
		args := []any{a.s("id"), u}
		if u == s.owner {
			cond = ""
			args = args[:1]
		}
		res := run(t, "DELETE FROM devices WHERE id=? AND host=0"+cond, args...)
		count, _ := res.RowsAffected()
		need(count == 1, 403, "Устройство недоступно")
		return ok
	case "profile":
		name := a.s("name")
		valid(name, one(t, "SELECT nick FROM users WHERE id=?", u).s("nick"))
		run(t, "UPDATE users SET name=? WHERE id=?", name, u)
		return ok
	case "prefs":
		settings := parse(one(t, "SELECT settings FROM users WHERE id=?", u).s("settings"))
		k := a.s("key")
		need(slices.Contains([]string{"folders", "collections", "together", "notify", "sound", "theme", "accent", "size", "compact", "motion", "typing", "avatar", "chatStyle"}, k), 400, "Настройка недоступна")
		v := a["value"]
		switch k {
		case "avatar":
			need(strings.HasPrefix(a.s("value"), "data:image/jpeg;base64,") && len(a.s("value")) < 165000, 400, "Выберите фото меньшего размера")
		case "theme", "size":
			n, ok := v.(float64)
			need(ok && n == float64(int(n)) && ((k == "theme" && n >= 0 && n <= 2) || (k == "size" && n >= 13 && n <= 23)), 400, "Неверное значение")
		case "chatStyle":
			_, ok := v.(map[string]any)
			need(ok && len(js(v)) <= 32768, 400, "Проверьте настройки оформления чата")
		case "accent":
			need(len(a.s("value")) == 7 && strings.HasPrefix(a.s("value"), "#"), 400, "Неверный цвет")
		case "folders", "collections":
			items, ok := v.([]any)
			need(ok && len(items) <= 128, 400, "Неверный список")
			for _, item := range items {
				if k == "collections" {
					_, ok := item.(string)
					need(ok, 400, "Неверное название")
				} else {
					f, ok := item.(map[string]any)
					need(ok, 400, "Неверная папка")
					_, ok = f["title"].(string)
					need(ok, 400, "Проверьте название")
					if f["ids"] == nil {
						f["ids"] = []string{}
					}
				}
			}
		default:
			_, ok := v.(bool)
			need(ok, 400, "Нужен переключатель")
		}
		settings[k] = v
		need(len(js(settings)) <= 220000, 400, "Слишком много данных профиля")
		run(t, "UPDATE users SET settings=? WHERE id=?", js(settings), u)
		return ok
	case "chat":
		ids, _ := a["ids"].([]any)
		name := a.s("title")
		need(len(ids) > 0 && len(ids) <= 200 && len([]rune(name)) <= 64, 400, "Выберите собеседников")
		kind, role := "group", "admin"
		if name == "" {
			need(len(ids) == 1, 400, "Введите название группы")
			need(text(ids[0]) != u, 400, "Выберите другого участника")
			kind, role = "direct", "member"
			old := one(t, "SELECT id FROM rooms JOIN members m ON id=m.room WHERE kind='direct' AND m.uid=? AND id IN(SELECT room FROM members WHERE uid=?)", u, text(ids[0]))
			if old.s("id") != "" {
				return old
			}
		}
		r = uuid()
		run(t, "INSERT INTO rooms VALUES(?,?,?)", r, name, kind)
		run(t, "INSERT INTO members(room,uid,role) VALUES(?,?,?)", r, u, role)
		for _, v := range ids {
			need(text(v) != u && one(t, "SELECT * FROM users WHERE id=?", text(v)).s("id") != "", 400, "Проверьте участников")
			run(t, "INSERT OR IGNORE INTO members(room,uid,role) VALUES(?,?,'member')", r, text(v))
		}
		return D{"id": r}
	case "sync":
		me := one(t, "SELECT * FROM users WHERE id=?", u)
		rev := one(t, "SELECT rev FROM hub").i("rev")
		since := a.i("cursor")
		full := since <= 0 || since > rev || since < rev-1000
		users := rows(t, "SELECT id,name,nick,json_extract(settings,'$.avatar') avatar FROM users ORDER BY name")
		for _, user := range users {
			user["online"] = s.online(user.s("id"))
		}
		rooms := rows(t, `SELECT id,title,kind,role,seen,got,mute,archive,
 (SELECT count(*) FROM messages WHERE room=id AND seq>seen AND uid<>? AND json_extract(body,'$.deleted') IS NULL) unread,
 (SELECT count(*) FROM messages WHERE room=id AND seq>seen AND uid<>? AND EXISTS (SELECT 1 FROM json_each(messages.body,'$.mentions') WHERE value=?)) mentions
 FROM rooms JOIN members ON id=room WHERE uid=?`, u, u, u, u)
		msgs := []D{}
		for _, c := range rooms {
			c["people"] = rows(t, "SELECT uid,role,got,seen FROM members WHERE room=?", c["id"])
			if full {
				msgs = append(msgs, roomPage(t, c.s("id"), u, 0)...)
			}
		}
		if !full {
			msgs = syncChanges(t, u, since)
		}
		devices := rows(t, "SELECT id,uid,label,expires,host FROM devices WHERE expires>? AND (uid=? OR ?=?)", now(), u, u, s.owner)
		tickets := []D{}
		for _, q := range s.pending {
			if q.Exp > now() && q.Target == u && q.Status == "" {
				ticket := D{"id": q.ID, "nick": q.Nick, "name": q.Name, "device": q.Device}
				if q.Assisted {
					if d.i("host") != 1 {
						continue
					}
					ticket["assisted"] = true
				} else {
					ticket["code"] = q.Code
				}
				tickets = append(tickets, ticket)
			}
		}
		return D{"me": u, "owner": s.owner, "device": d["id"], "settings": parse(me.s("settings")), "users": users, "rooms": rooms, "messages": msgs, "devices": devices, "tickets": tickets, "cursor": rev, "full": full}
	}
	mem := one(t, "SELECT * FROM members JOIN rooms ON room=id WHERE room=? AND uid=?", r, u)
	need(mem.s("uid") == u, 403, "Нет доступа к беседе")
	switch op {
	case "thread":
		return threadHistory(t, a, r, u)
	case "media":
		return mediaHistory(t, a, u, r)
	case "history", "search":
		if op == "history" {
			return D{"messages": roomPage(t, r, u, a.i("before"))}
		}
		query := strings.ToLower(a.s("query"))
		found := []D{}
		before := a.i("before")
		if before <= 0 {
			before = 1 << 62
		}
		for len(found) < 100 {
			list := unpack(rows(t, fields+"WHERE room=? AND seq<? ORDER BY seq DESC LIMIT 150", r, before), u)
			for _, m := range list {
				before = m.i("seq")
				if !m.b("deleted") && (strings.Contains(strings.ToLower(m.s("text")+" "+m.s("filename")), query) || taskMatches(m, query)) {
					found = append(found, m)
					if len(found) == 100 {
						break
					}
				}
			}
			if len(list) < 150 {
				break
			}
		}
		return D{"messages": found}
	case "member":
		who := a.s("id")
		need(mem.s("kind") == "group" && mem.s("role") == "admin" && who != u && (r != "general" || who != s.owner), 403, "Нужны права администратора")
		need(one(t, "SELECT id FROM users WHERE id=?", who).s("id") != "", 400, "Нет участника")
		role := a.s("role")
		if role == "remove" {
			need(r != "general", 403, "Общий доступен всем")
			run(t, "DELETE FROM members WHERE room=? AND uid=?", r, who)
		} else {
			need(role == "admin" || role == "member", 400, "Выберите роль")
			run(t, "INSERT INTO members(room,uid,role) VALUES(?,?,?) ON CONFLICT(room,uid) DO UPDATE SET role=excluded.role", r, who, role)
		}
		return ok
	case "mute", "archive":
		run(t, "UPDATE members SET "+op+"=? WHERE room=? AND uid=?", a.b("value"), r, u)
		return ok
	case "ack":
		seen := int64(0)
		if a.b("read") {
			seen = n
		}
		if mem.i("got") >= n && mem.i("seen") >= seen {
			return D{"same": true}
		}
		need(one(t, "SELECT seq FROM messages WHERE seq=? AND room=?", n, r).i("seq") == n, 400, "Неизвестное сообщение")
		run(t, "UPDATE members SET seen=max(seen,?),got=max(got,?) WHERE room=? AND uid=?", seen, n, r, u)
		return ok
	}
	rev := one(t, "UPDATE hub SET rev=rev+1 RETURNING rev").i("rev")
	body := a.s("text")
	if _, present := a["design"]; op == "send" && present {
		validateDesign(a)
		body = "Оформление чата"
	}
	sticker := ""
	if raw, present := a["sticker"]; op == "send" && present {
		sticker, _ = raw.(string)
		label, valid := stickerLabels[sticker]
		need(valid, 400, "Неизвестный стикер")
		need(a["file"] == nil && a["options"] == nil && (a["rain"] == nil || a["rain"] == false), 400, "Стикер отправляется отдельным сообщением")
		body = "Стикер · " + label
	}
	need(len([]rune(body)) <= 12000, 400, "Максимум 12 000 символов")
	if op == "send" || op == "save" {
		cid := a.s("cid")
		need(len(a.s("collection")) <= 200, 400, "Слишком длинное имя подборки")
		need(len(cid) >= 16 && len(cid) <= 80, 400, "Нужен ID сообщения")
		existing := one(t, "SELECT seq,room FROM messages WHERE uid=? AND cid=?", u, cid)
		if existing.i("seq") > 0 {
			need(existing.s("room") == r, 409, "Конфликт ID")
			return existing
		}
		m := D{"text": body, "time": time.Now().UTC().Format(time.RFC3339Nano), "silent": a.b("silent"), "collection": a.s("collection")}
		if op == "save" {
			need(r == u, 403, "Выберите Избранное")
			need(a["thread"] == nil && a["quoteText"] == nil, 400, "Сохраните сообщение без комментария")
			src := one(t, fields+"WHERE seq=? AND room IN (SELECT room FROM members WHERE uid=?)", n, u)
			need(src.s("room") != "" && src.s("room") != u, 403, "Недоступный источник")
			orig := parse(src.s("body"))
			need(!orig.b("deleted"), 410, "Сообщение удалено")
			if orig["options"] != nil {
				savePoll(m, orig, u)
			}
			if orig["tasks"] != nil {
				m["tasks"], m["frozen"] = orig["tasks"], true
			}
			for _, k := range []string{"text", "file", "filename", "mime", "size", "rain", "sticker", "design"} {
				if v, yes := orig[k]; yes {
					m[k] = v
				}
			}
			m["source"] = src["room"]
			m["author"] = src["uid"]
			m["original"] = n
		} else {
			if _, present := a["tasks"]; present {
				need(r != u, 403, "Создайте список в чате")
				createTasks(m, a)
			}
			if design, present := a["design"]; present {
				m["design"] = design
			}
			if sticker != "" {
				m["sticker"] = sticker
			}
			if a.b("rain") {
				m["rain"] = true
			}
			attachThread(t, a, m, r, u)
			if _, yes := a["options"]; yes {
				createPoll(m, a)
			}
			if file := a.s("file"); file != "" {
				f := one(t, "SELECT * FROM files WHERE id=? AND room=? AND uid=?", file, r, u)
				need(f.s("id") != "", 403, "Файл недоступен")
				m["file"] = file
				m["filename"] = f["name"]
				m["mime"] = f["mime"]
				m["size"] = f["size"]
			}
			need(body != "" || m["file"] != nil, 400, "Пустое сообщение")
		}
		if op == "send" {
			updateMentions(t, m, r)
		}
		seq, e := run(t, "INSERT INTO messages(room,uid,cid,rev,body) VALUES(?,?,?,?,?)", r, u, cid, rev, js(m)).LastInsertId()
		must(e)
		if root := m.i("thread"); root > 0 {
			changeCommentCount(t, r, root, rev, 1)
		}
		return D{"seq": seq}
	}
	row := one(t, "SELECT uid,body FROM messages WHERE room=? AND seq=?", r, n)
	need(row.s("uid") != "", 404, "Сообщение не найдено")
	m := parse(row.s("body"))
	need(!m.b("deleted"), 410, "Сообщение удалено")
	switch op {
	case "edit", "delete", "collection":
		need(row.s("uid") == u, 403, "Это чужое сообщение")
		if op == "delete" {
			deleted := D{"deleted": true, "time": m["time"]}
			if root := m.i("thread"); root > 0 {
				deleted["thread"] = root
				changeCommentCount(t, r, root, rev, -1)
			} else if m.i("comments") > 0 {
				deleted["comments"] = m["comments"]
			}
			m = deleted
		} else if op == "collection" {
			need(r == u, 403, "Только для избранного")
			m["collection"] = a.s("collection")
		} else {
			need(m["design"] == nil, 409, "Оформление чата нельзя редактировать")
			need(m["sticker"] == nil, 409, "Стикер нельзя редактировать")
			need(body != "", 400, "Введите текст")
			if m["tasks"] != nil {
				need(!m.b("frozen"), 409, "Сохранённый список нельзя изменить")
				_, changingItems := a["tasks"]
				need(!changingItems, 400, "Можно изменить только заголовок списка")
				validateTaskHeading(a)
			}
			if m["options"] != nil {
				votes, _ := m["votes"].(map[string]any)
				need(!pollClosed(m) && !m.b("started") && len(votes) == 0, 409, "Вопрос можно изменить только до начала голосования")
				validateQuestion(a)
			}
			m["text"] = body
			m["edited"] = true
			updateMentions(t, m, r)
		}
	case "pin":
		need(mem.s("kind") != "group" || mem.s("role") == "admin", 403, "Закрепляет администратор")
		m["pin"] = !m.b("pin")
	case "react":
		reactions, _ := m["reactions"].(map[string]any)
		if reactions == nil {
			reactions = map[string]any{}
		}
		emoji := a.s("emoji")
		need(len([]rune(emoji)) <= 8, 400, "Слишком длинная реакция")
		if reactions[u] == emoji || emoji == "" {
			delete(reactions, u)
		} else {
			reactions[u] = emoji
		}
		m["reactions"] = reactions
	case "task":
		changeTask(m, a, u, row.s("uid"))
	case "vote":
		castVote(m, a, u)
	case "stopPoll":
		need(m["options"] != nil, 400, "Опрос не найден")
		need(row.s("uid") == u || (mem.s("kind") == "group" && mem.s("role") == "admin"), 403, "Остановить опрос может автор или администратор")
		need(!pollClosed(m), 409, "Опрос завершён")
		m["closed"] = true
	default:
		panic(Fault{400, "Неизвестное действие"})
	}
	run(t, "UPDATE messages SET rev=?,body=? WHERE seq=?", rev, js(m), n)
	return ok
}
