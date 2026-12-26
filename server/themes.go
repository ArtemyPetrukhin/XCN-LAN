package main

import (
	"database/sql"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Keep the library out of preferences and chat sync. The revision travels
// only with the owner's Saved Messages. A list is fetched on demand.
func initThemes(t *sql.Tx) {
	run(t, `CREATE TABLE IF NOT EXISTS personal_themes(
       uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       id TEXT NOT NULL, title TEXT NOT NULL, design TEXT NOT NULL,
       version INTEGER NOT NULL, receipt TEXT NOT NULL, removed INTEGER NOT NULL DEFAULT 0,
       PRIMARY KEY(uid,id));
       CREATE UNIQUE INDEX IF NOT EXISTS theme_order ON personal_themes(uid,version);`)
}

func themeRevision(t *sql.Tx, u string) int64 {
	return one(t, "SELECT version FROM personal_themes WHERE uid=? ORDER BY version DESC LIMIT 1", u).i("version")
}

func themeLibrary(t *sql.Tx, u string, a D) D {
	revision := themeRevision(t, u)
	list := func(same bool) D {
		items := rows(t, "SELECT id,title,design,version FROM personal_themes WHERE uid=? AND removed=0 ORDER BY version DESC", u)
		for _, item := range items {
			item["design"] = parse(item.s("design"))
		}
		return D{"version": revision, "items": items, "same": same}
	}
	mode := a.s("mode")
	if mode == "list" {
		return list(true)
	}
	id, ok := a["id"].(string)
	need(ok && len(id) >= 16 && folderID.MatchString(id), 400, "Проверьте идентификатор темы")
	prior := one(t, "SELECT title,design,version,receipt,removed FROM personal_themes WHERE uid=? AND id=?", u, id)
	stamp := hash(js(a))
	if prior.s("receipt") == stamp {
		return list(true)
	}
	title, design := prior.s("title"), prior.s("design")
	const conflict = "Эту тему уже изменили на другом устройстве. Откройте её заново."
	switch mode {
	case "create":
		need(len(prior) == 0 && a["version"] == nil, 409, conflict)
		need(one(t, "SELECT count(*) AS n FROM personal_themes WHERE uid=? AND removed=0", u).i("n") < 24, 400, "У вас уже 24 темы. Удалите одну, чтобы сохранить новую.")
	case "rename", "replace", "remove":
		need(prior.i("removed") == 0 && len(prior) > 0 && threadSeq(a["version"], false) == prior.i("version"), 409, conflict)
	default:
		need(false, 400, "Проверьте действие с темой")
	}
	if mode == "create" || mode == "rename" {
		raw, valid := a["title"].(string)
		title = strings.TrimSpace(raw)
		need(valid && title != "" && utf8.RuneCountInString(title) <= 40 && strings.IndexFunc(title, unicode.IsControl) < 0, 400, "Введите название до 40 символов")
		for _, other := range rows(t, "SELECT title FROM personal_themes WHERE uid=? AND id<>? AND removed=0", u, id) {
			need(!strings.EqualFold(title, other.s("title")), 409, "Такое название уже есть. Придумайте другое.")
		}
	} else {
		need(a["title"] == nil, 400, "Проверьте действие с названием темы")
	}
	if mode == "create" || mode == "replace" {
		validateDesign(a)
		design = js(a["design"])
	} else {
		need(a["design"] == nil, 400, "Проверьте действие с оформлением")
	}
	var removed int64
	if mode == "remove" {
		// Erase the actual content immediately, retain the operation ID for
		// late retries. Keep the newest row so revision never moves backwards.
		removed, title, design = now(), "", ""
	}
	revision++
	run(t, `INSERT INTO personal_themes(uid,id,title,design,version,receipt,removed) VALUES(?,?,?,?,?,?,?)
         ON CONFLICT(uid,id) DO UPDATE SET title=excluded.title,design=excluded.design,
         version=excluded.version,receipt=excluded.receipt,removed=excluded.removed`, u, id, title, design, revision, stamp, removed)
	run(t, "DELETE FROM personal_themes WHERE uid=? AND removed>0 AND removed<? AND version<?", u, now()-30*86400, revision)
	return list(false)
}
