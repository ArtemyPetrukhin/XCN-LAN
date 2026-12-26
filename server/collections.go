package main

import (
	"database/sql"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

// A previous release can still edit the list using prefs. Track those
// writes as well, so that an old confirmation cannot delete a new collection
// that happens to share the old name.
func initCollections(t *sql.Tx) {
	initCollectionKeys(t)
	run(t, `CREATE TABLE IF NOT EXISTS collection_state(
    uid TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    version INTEGER NOT NULL, reset INTEGER NOT NULL DEFAULT 0);
  CREATE TRIGGER IF NOT EXISTS collection_modified AFTER UPDATE OF settings ON users
    WHEN json_extract(OLD.settings,'$.collections') IS NOT json_extract(NEW.settings,'$.collections')
  BEGIN
    INSERT INTO collection_state(uid,version) VALUES(NEW.id,1)
      ON CONFLICT(uid) DO UPDATE SET version=version+1;
  END;
  CREATE TABLE IF NOT EXISTS collection_receipts(
    uid TEXT REFERENCES users(id) ON DELETE CASCADE,cid TEXT,stamp TEXT NOT NULL,
    version INTEGER NOT NULL, created INTEGER NOT NULL,PRIMARY KEY(uid,cid));
  CREATE INDEX IF NOT EXISTS collection_expiry ON collection_receipts(created)`)
}

func collectionState(t *sql.Tx, u string) D {
	return one(t, "SELECT version,reset FROM collection_state WHERE uid=?", u)
}

func collectionTitle(raw any) string {
	title, ok := raw.(string)
	title = strings.TrimSpace(title)
	need(ok && title != "" && len(title) <= 200 && utf8.RuneCountInString(title) <= 64 && strings.IndexFunc(title, unicode.IsControl) < 0, 400, "Введите название до 64 символов и 200 байт")
	need(!strings.EqualFold(title, "Все записи") && !strings.EqualFold(title, "Без подборки"), 400, "Выберите другое название")
	return title
}

func savedNames(settings D) []string {
	entries, _ := settings["collections"].([]any)
	names := make([]string, 0, len(entries))
	for _, item := range entries {
		if name, ok := item.(string); ok {
			names = append(names, name)
		}
	}
	return names
}

func manageCollection(t *sql.Tx, u string, a D) D {
	need(a.s("room") == u, 403, "Изменять можно только свои подборки")
	cid := a.s("cid")
	need(folderID.MatchString(cid) && len(cid) >= 16, 400, "Обновите запрос")
	stamp := hash(js(a))
	prior := one(t, "SELECT stamp,version FROM collection_receipts WHERE uid=? AND cid=?", u, cid)
	if len(prior) > 0 {
		need(prior.s("stamp") == stamp, 409, "Запрос уже использован")
		return D{"ok": true, "same": true, "version": prior.i("version")}
	}
	data := parse(one(t, "SELECT settings FROM users WHERE id=?", u).s("settings"))
	names := savedNames(data)
	mode := a.s("mode")
	old := a.s("name")
	var title string
	var seq int64
	var previous string
	if mode != "remove" {
		title = collectionTitle(a["title"])
	}
	position := -1
	if mode == "create" {
		need(old == "" && len(names) < 128, 400, "Можно создать не более 128 подборок")
		if raw, ok := a["seq"]; ok {
			seq = threadSeq(raw, false)
			saved := one(t, "SELECT "+savedGroup+" AS label FROM messages WHERE room=? AND seq=? AND "+savedActive, u, seq)
			need(len(saved) > 0, 404, "Запись больше недоступна")
			label, valid := a["previous"].(string)
			need(valid && label == saved.s("label"), 409, "Запись уже перенесли. Выберите её ещё раз.")
			previous = label
		}
	} else {
		need((mode == "rename" || mode == "remove") && old != "" && a["seq"] == nil, 400, "Проверьте действие с подборкой")
		need(threadSeq(a["version"], true) == collectionState(t, u).i("version"), 409, "Подборки изменились на другом устройстве. Откройте список заново.")
		position = slices.Index(names, old)
		need(position >= 0, 409, "Подборка больше недоступна")
		need(mode != "remove" || a["title"] == nil, 400, "Проверьте удаляемую подборку")
		need(old != title, 400, "Введите новое название")
	}
	if mode != "remove" {
		for i, name := range names {
			need(i == position || !strings.EqualFold(name, title), 409, "Подборка с таким названием уже есть")
		}
	}
	switch mode {
	case "create":
		names = append(names, title)
	case "rename":
		run(t, "UPDATE collection_keys SET title=? WHERE uid=? AND title=?", title, u, old)
		names[position] = title
	case "remove":
		names = slices.Delete(names, position, position+1)
	}
	data["collections"] = names
	storePreferences(t, u, data)
	if mode != "create" || seq > 0 {
		rev := one(t, "UPDATE hub SET rev=rev+1 RETURNING rev").i("rev")
		query := "UPDATE messages SET body=json_set(body,'$.collection',?),rev=? WHERE room=? AND " + savedActive + " AND " + savedGroup + "=?"
		args := []any{title, rev, u, old}
		if seq > 0 {
			query += " AND seq=?"
			args[3] = previous
			args = append(args, seq)
		}
		changed, err := run(t, query, args...).RowsAffected()
		must(err)
		need(seq == 0 || changed == 1, 409, "Не удалось переместить запись")
		if changed > 100 {
			// Thousands of edited notes can share a single revision. Only this
			// profile needs a fresh window instead of an unbounded sync delta.
			run(t, "UPDATE collection_state SET reset=? WHERE uid=?", rev, u)
		}
	}
	version := collectionState(t, u).i("version")
	run(t, "DELETE FROM collection_receipts WHERE created<?", now()-7*86400)
	run(t, "INSERT INTO collection_receipts(uid,cid,stamp,version,created) VALUES(?,?,?,?,?)", u, cid, stamp, version, now())
	return D{"ok": true, "version": version}
}
