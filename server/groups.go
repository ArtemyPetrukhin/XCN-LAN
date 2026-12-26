package main

import (
	"database/sql"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Old clients keep using rooms.title. A separate extension leaves the
// three-column INSERT used by the previous server intact on rollback.
func initGroupProfiles(t *sql.Tx) {
	run(t, `CREATE TABLE IF NOT EXISTS group_profiles(
 group_id TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
 about TEXT NOT NULL, tone TEXT NOT NULL, symbol TEXT NOT NULL,
 version INTEGER NOT NULL
 )`)
}

func groupText(value any, description bool) string {
	s, ok := value.(string)
	need(ok, 400, "Проверьте текст группы")
	if description {
		s = strings.ReplaceAll(s, "\r\n", "\n")
	}
	for _, r := range s {
		if r == '\n' && description {
			continue
		}
		need(!unicode.IsControl(r) && !unicode.In(r, unicode.Bidi_Control, unicode.Zl, unicode.Zp), 400, "Уберите управляющие знаки")
	}
	s = strings.TrimSpace(s)
	count := utf8.RuneCountInString(s)
	if description {
		need(count <= 180 && strings.Count(s, "\n") <= 3, 400, "В описании допустимы 4 строки и 180 символов")
	} else {
		need(count > 0 && count <= 64, 400, "В названии должно быть от 1 до 64 символов")
		need(strings.IndexFunc(s, func(r rune) bool { return unicode.IsGraphic(r) && !unicode.Is(unicode.M, r) && !unicode.IsSpace(r) }) >= 0, 400, "Введите видимое название группы")
	}
	return s
}

func changeGroupProfile(t *sql.Tx, mem, a D) D {
	room := mem.s("room")
	need(mem.s("kind") == "group" && mem.s("role") == "admin" && room != "general", 403, "Изменить группу может её администратор")
	title := groupText(a["title"], false)
	about := groupText(a["about"], true)
	tone, ok := a["tone"].(string)
	need(ok && slices.Contains([]string{"", "mint", "sky", "violet", "coral", "amber", "rose", "ice"}, tone), 400, "Выберите цвет значка")
	symbol, ok := a["symbol"].(string)
	need(ok && slices.Contains([]string{"", "🏕️", "🎬", "☕", "🍕", "🚲", "🎮", "🪩", "🎧", "🛠️", "✨", "🌊", "💬"}, symbol) && (tone != "" || symbol == ""), 400, "Выберите значок группы")
	base, ok := a["base"].(float64)
	need(ok && base >= 0 && base == float64(int64(base)), 400, "Нужна версия группы")
	old := one(t, "SELECT about,tone,symbol,version FROM group_profiles WHERE group_id=?", room)
	version := old.i("version")
	if title == mem.s("title") && about == old.s("about") && tone == old.s("tone") && symbol == old.s("symbol") {
		return D{"ok": true, "same": true, "groupVersion": version}
	}
	need(int64(base) == version, 409, "Другой администратор изменил группу. Сравните изменения перед сохранением.")
	run(t, "UPDATE rooms SET title=? WHERE id=?", title, room)
	run(t, `INSERT INTO group_profiles(group_id,about,tone,symbol,version) VALUES (?,?,?,?,?)
 ON CONFLICT(group_id) DO UPDATE SET about=excluded.about,tone=excluded.tone,symbol=excluded.symbol,version=excluded.version`, room, about, tone, symbol, version+1)
	return D{"ok": true, "groupVersion": version + 1}
}
