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
		delete(m, "pinOrder")
		// Legacy helpers allowed edits to copies. Never label an altered
		// message with the original author's name.
		if m.b("forwarded") && m.b("edited") {
			delete(m, "forwardAuthor")
		}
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

// Only the author may receive this snapshot, after all access checks.
type editConflict string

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
	if s.hosted != nil {
		if result := s.hostedCommand(t, a, d); result != nil {
			return result
		}
	}
	switch op {
	case "approve", "deny":
		for _, q := range s.pending {
			if q.Target == u && q.ID == a.s("id") && q.Exp > now() && q.Status == "" {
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
	case "deviceName":
		nameDevice(t, u, a)
		return ok
	case "revokeOthers":
		count := revokeOthers(t, u, d.s("id"), a)
		if s.hosted != nil {
			run(t, "DELETE FROM access_requests WHERE recipient=? AND kind='link'", u)
		}
		return D{"ok": true, "count": count}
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
	case "folder":
		return changeFolder(t, u, a)
	case "themeLibrary":
		return themeLibrary(t, u, a)
	case "manageCollection":
		return manageCollection(t, u, a)
	case "prefs":
		settings := parse(one(t, "SELECT settings FROM users WHERE id=?", u).s("settings"))
		k := a.s("key")
		need(slices.Contains([]string{"folders", "collections", "together", "notify", "sound", "theme", "accent", "size", "compact", "motion", "typing", "avatar", "chatStyle"}, k), 400, "Настройка недоступна")
		v := a["value"]
		switch k {
		case "avatar":
			v = validateAvatar(v)
			if expected, present := a["previousAvatar"]; present {
				prior, ok := expected.(string)
				stored, _ := settings["avatar"].(string)
				need(ok, 400, "Проверьте версию фото")
				need(stored == v || prior == avatarVersion(stored), 409, "Фото изменилось на другом устройстве. Проверьте выбор.")
			}
		case "theme", "size":
			n, ok := v.(float64)
			need(ok && n == float64(int(n)) && ((k == "theme" && n >= 0 && n <= 2) || (k == "size" && n >= 13 && n <= 23)), 400, "Неверное значение")
		case "chatStyle":
			_, ok := v.(map[string]any)
			need(ok && len(js(v)) <= 32768, 400, "Проверьте настройки оформления чата")
			if updates, present := a["styleChanges"]; present {
				v = applyStyleChanges(t, u, settings, updates)
			}
		case "accent":
			need(rgbHex.MatchString(a.s("value")), 400, "Неверный цвет")
			v = strings.ToLower(a.s("value"))
		case "folders":
			v = folders(v, true)
		case "collections":
			items, ok := v.([]any)
			need(ok && len(items) <= 128, 400, "Неверный список")
			for _, item := range items {
				_, ok := item.(string)
				need(ok, 400, "Неверное название")
			}
		default:
			_, ok := v.(bool)
			need(ok, 400, "Нужен переключатель")
		}
		if k == "avatar" && v == "" {
			delete(settings, k)
		} else {
			settings[k] = v
		}
		storePreferences(t, u, settings)
		if k == "chatStyle" && a["styleChanges"] != nil {
			return D{"ok": true, "style": v}
		}
		if k == "avatar" {
			return D{"ok": true, "avatarVersion": avatarVersion(v.(string))}
		}
		return ok
	case "chat":
		ids, _ := a["ids"].([]any)
		name := ""
		if raw, specified := a["title"]; specified && raw != "" {
			name = groupText(raw, false)
		}
		need(len(ids) > 0 && len(ids) <= 200, 400, "Выберите собеседников")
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
	case "locate":
		return locateMessage(t, u, a)
	case "sync":
		me := one(t, "SELECT * FROM users WHERE id=?", u)
		rev := one(t, "SELECT rev FROM hub").i("rev")
		since := a.i("cursor")
		collections := collectionState(t, u)
		full := since <= 0 || since > rev || since < rev-1000 || since < collections.i("reset")
		settings := parse(me.s("settings"))
		users := s.profileRoster(t, a, settings)
		for _, user := range users {
			user["online"] = s.online(user.s("id"))
		}
		rooms := rows(t, `SELECT id,title,kind,role,seen,got,mute,archive,
 coalesce((SELECT rank FROM room_pins p WHERE p.room=members.room AND p.uid=members.uid),0) AS pinRank,
 about,tone,symbol,version AS groupVersion,coalesce(revision,0) AS rosterVersion
 FROM rooms JOIN members ON id=room LEFT JOIN group_profiles ON group_id=id LEFT JOIN group_rosters ON roster_room=id WHERE uid=?`, u)
		msgs := []D{}
		for _, c := range rooms {
			if c.s("kind") == "saved" && c.s("id") == u {
				c["savedCounts"] = s.savedCounts(t, u, settings)
				c["collectionVersion"] = collections.i("version")
				c["collectionKeys"] = collectionKeys(t, u)
				c["themeRevision"] = themeRevision(t, u)
			}
			if c.s("kind") != "group" || c.s("id") == "general" {
				delete(c, "rosterVersion")
			}
			if c.i("groupVersion") == 0 {
				delete(c, "about")
				delete(c, "tone")
				delete(c, "symbol")
				delete(c, "groupVersion")
			}
			// 0 and 1 retain their original meaning. Older clients see the
			// selective setting as muted and won't send unwanted alerts.
			switch c.i("mute") {
			case 0:
				c["alerts"] = "all"
			case 2:
				c["alerts"], c["mute"] = "important", 1
			default:
				c["alerts"] = "off"
			}
			attachReadState(t, c, u)
			c["people"] = rows(t, "SELECT uid,role,got,seen FROM members WHERE room=?", c["id"])
			if full {
				msgs = append(msgs, roomPage(t, c.s("id"), u, 0)...)
			}
		}
		if !full {
			msgs = syncChanges(t, u, since)
		}
		attachLater(t, rooms, u)
		attachScheduled(t, rooms, u)
		attachMessagePins(t, rooms, u)
		devices := s.deviceList(t, u, d.s("id"))
		// A new application must not replace a code currently being compared.
		pending := make([]*Ticket, 0, len(s.pending))
		for _, q := range s.pending {
			if q.Exp > now() && q.Target == u && q.Status == "" && (!q.Assisted || d.i("host") == 1) {
				pending = append(pending, q)
			}
		}
		slices.SortFunc(pending, func(a, b *Ticket) int {
			if order := a.Created.Compare(b.Created); order != 0 {
				return order
			}
			return strings.Compare(a.ID, b.ID)
		})
		tickets := make([]D, 0, len(pending))
		for _, q := range pending {
			ticket := D{"id": q.ID, "nick": q.Nick, "name": q.Name, "device": q.Device}
			if q.Assisted {
				ticket["assisted"] = true
			} else {
				ticket["code"] = q.Code
				if q.Link && q.Recovery == "" {
					ticket["link"] = true
				}
			}
			tickets = append(tickets, ticket)
		}
		settings["folders"] = folders(settings["folders"], false)
		if s.hosted != nil {
			tickets = s.hostedTickets(t, u)
		}
		result := D{"me": u, "owner": s.owner, "device": d["id"], "settings": settings, "scheduleAPI": 1, "serverNow": now(), "deliveryAPI": 1, "folderAPI": 1, "uploadAPI": 1, "searchAPI": 1, "calendarAPI": 1, "aroundAPI": 1, "globalSearchAPI": 1, "discussionAPI": 1, "alertAPI": 1, "deviceAPI": 1, "roomPinAPI": 1, "messagePinAPI": 1, "groupAPI": 1, "avatarAPI": 1, "leaveAPI": 1, "forwardAPI": 1, "laterAPI": 1, "messageLinkAPI": 1, "users": users, "rooms": rooms, "messages": msgs, "devices": devices, "tickets": tickets, "cursor": rev, "full": full}
		if s.hosted != nil {
			s.accessPanel(t, u, result)
		}
		return result
	}
	mem := one(t, "SELECT * FROM members JOIN rooms ON room=id WHERE room=? AND uid=?", r, u)
	need(mem.s("uid") == u, 403, "Нет доступа к беседе")
	switch op {
	case "thread":
		page := threadHistory(t, a, r, u)
		page["cursor"] = one(t, "SELECT rev FROM hub").i("rev")
		return page
	case "media":
		return mediaHistory(t, a, u, r)
	case "history":
		return D{"messages": roomPage(t, r, u, a.i("before")), "cursor": one(t, "SELECT rev FROM hub").i("rev")}
	case "leaveGroup":
		return leaveGroup(t, mem, a)
	case "member":
		who := a.s("id")
		need(mem.s("kind") == "group" && mem.s("role") == "admin" && who != u && (r != "general" || who != s.owner), 403, "Нужны права администратора")
		need(one(t, "SELECT id FROM users WHERE id=?", who).s("id") != "", 400, "Нет участника")
		role := a.s("role")
		if expected, ok := a["previous"]; ok {
			actual := one(t, "SELECT role FROM members WHERE room=? AND uid=?", r, who).s("role")
			need(expected == actual, 409, "Роль участника изменилась. Проверьте её ещё раз.")
		}
		if role == "remove" {
			need(r != "general", 403, "Общий доступен всем")
			run(t, "DELETE FROM members WHERE room=? AND uid=?", r, who)
		} else {
			need(role == "admin" || role == "member", 400, "Выберите роль")
			run(t, "INSERT INTO members(room,uid,role) VALUES(?,?,?) ON CONFLICT(room,uid) DO UPDATE SET role=excluded.role", r, who, role)
		}
		return ok
	case "groupProfile":
		return changeGroupProfile(t, mem, a)
	case "schedule":
		return s.scheduledCommand(t, a, mem)
	case "later":
		return setLater(t, mem, a)
	case "pin":
		return setMessagePin(t, mem, a)
	case "roomPin":
		return setRoomPin(t, mem, a)
	case "alerts":
		mode, _ := a["mode"].(string)
		var value int
		switch mode {
		case "all":
			value = 0
		case "off":
			value = 1
		case "important":
			value = 2
		default:
			panic(Fault{400, "Выберите режим уведомлений"})
		}
		run(t, "UPDATE members SET mute=? WHERE room=? AND uid=?", value, r, u)
		return ok
	case "mute", "archive":
		run(t, "UPDATE members SET "+op+"=? WHERE room=? AND uid=?", a.b("value"), r, u)
		return ok
	case "ack":
		return acknowledge(t, mem, n, a.b("read"))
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
		m := D{"text": body, "time": time.Now().UTC().Format(time.RFC3339Nano), "silent": a.b("silent"), "collection": resolveDestination(t, u, r, a)}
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
			if orig.b("forwarded") {
				m["forwarded"], m["frozen"] = true, true
				if !orig.b("edited") && orig["forwardAuthor"] != nil {
					m["forwardAuthor"] = orig["forwardAuthor"]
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
		confirmed := D{"seq": seq}
		if a["collectionKey"] != nil && m.s("collection") == "" {
			confirmed["unfiled"] = true
		}
		return confirmed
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
			name, valid := a["collection"].(string)
			need(valid && len(name) <= 200, 400, "Проверьте название подборки")
			if raw, ok := a["version"]; ok {
				need(collectionState(t, u).i("version") == threadSeq(raw, true), 409, "Подборки изменились. Откройте список заново.")
				data := parse(one(t, "SELECT settings FROM users WHERE id=?", u).s("settings"))
				need(name == "" || slices.Contains(savedNames(data), name), 409, "Подборка больше недоступна")
				need(m.s("collection") == name || m.s("collection") == a["previous"], 409, "Запись уже перенесли. Выберите её ещё раз.")
			}
			m["collection"] = strings.TrimSpace(name)
		} else {
			need(!m.b("forwarded"), 409, "Пересланную копию нельзя редактировать")
			need(m["design"] == nil, 409, "Оформление чата нельзя редактировать")
			need(m["sticker"] == nil, 409, "Стикер нельзя редактировать")
			// Clearing a caption must be explicit. A missing or null text
			// must never erase an existing caption.
			_, textPresent := a["text"].(string)
			need(textPresent && (body != "" || m.s("file") != ""), 400, "Введите текст")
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
			// Compare only text. A new reaction, comment or completed task
			// must not conflict with an edit to the message or list title.
			if raw, present := a["baseText"]; present {
				base, valid := raw.(string)
				need(valid, 400, "Нужен исходный текст сообщения")
				current := m.s("text")
				if current == body {
					return D{"ok": true, "same": true}
				}
				if current != base {
					panic(editConflict(current))
				}
			}
			m["text"] = body
			m["edited"] = true
			updateMentions(t, m, r)
		}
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
