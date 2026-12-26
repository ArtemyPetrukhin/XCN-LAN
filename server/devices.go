package main

import (
	"database/sql"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"
)

// These are display hints only. Keep a small set of family names and discard
// the raw user agent. Neither the browser nor a nickname grants access.
func sessionLabel(r *http.Request) string {
	if r.Header.Get("X-Client") == "mac" && r.Header.Get("Origin") == "" {
		return "ХСН · Mac"
	}
	ua := strings.ToLower(r.UserAgent())
	has := func(part string) bool { return strings.Contains(ua, part) }
	browser := "Браузер"
	switch {
	case has("edg/") || has("edgios/") || has("edga/"):
		browser = "Edge"
	case has("firefox/") || has("fxios/"):
		browser = "Firefox"
	case has("opr/") || has("opios/"):
		browser = "Opera"
	case has("yabrowser/"):
		browser = "Яндекс Браузер"
	case has("samsungbrowser/"):
		browser = "Samsung Internet"
	case has("chrome/") || has("crios/"):
		browser = "Chrome"
	case has("safari/") && has("version/"):
		browser = "Safari"
	}
	platform := ""
	switch {
	case has("iphone") || has("ipod"):
		platform = "iPhone"
	case has("ipad") || has("macintosh") && has("mobile/"):
		platform = "iPad"
	case has("android"):
		platform = "Android"
	case has("windows nt"):
		platform = "Windows"
	case has("macintosh"):
		platform = "macOS"
	case has("cros "):
		platform = "ChromeOS"
	case has("linux"):
		platform = "Linux"
	}
	if platform == "" {
		return browser
	}
	return browser + " · " + platform
}

func migrateDeviceNames(t *sql.Tx) {
	// Keep the original six-column devices table writable by older helpers.
	run(t, "CREATE TABLE IF NOT EXISTS device_names(device TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE, nickname TEXT NOT NULL)")
	run(t, "DELETE FROM device_names WHERE NOT EXISTS(SELECT 1 FROM devices WHERE id=device)")
}

func (s *Server) deviceList(t *sql.Tx, uid, current string) []D {
	// Alias and live state are private to one account. A host can revoke a
	// participant's session without access to their private device names.
	list := rows(t, `SELECT d.id,d.uid,d.label,d.expires,d.host,n.nickname AS alias
   FROM devices d LEFT JOIN device_names n ON d.id=n.device AND d.uid=?
   WHERE d.expires>? AND (d.uid=? OR ?=?)
   ORDER BY (d.id=?) DESC,(d.uid=?) DESC,d.uid,d.host DESC,d.expires DESC,d.id`, uid, now(), uid, uid, s.owner, current, uid)
	connected := map[string]bool{}
	for peer := range s.peers {
		if peer.uid == uid {
			connected[peer.device] = true
		}
	}
	for _, d := range list {
		if d.s("uid") == uid {
			d["online"] = connected[d.s("id")]
		}
		if d.s("alias") == "" {
			delete(d, "alias")
		}
	}
	return list
}

func nameDevice(t *sql.Tx, uid string, a D) {
	id := a.s("id")
	device := one(t, "SELECT id FROM devices WHERE uid=? AND id=? AND host=0 AND expires>?", uid, id, now())
	need(device.s("id") != "", 403, "Устройство недоступно")
	name, ok := a["name"].(string)
	need(ok, 400, "Укажите название устройства")
	for _, r := range name {
		need(!unicode.IsControl(r) && !unicode.In(r, unicode.Bidi_Control, unicode.Zl, unicode.Zp), 400, "Название должно быть в одну строку без управляющих знаков")
	}
	name = strings.TrimSpace(name)
	need(utf8.RuneCountInString(name) <= 40, 400, "Допустимо до 40 символов")
	if expected, present := a["previous"]; present {
		old := one(t, "SELECT nickname FROM device_names WHERE device=?", id).s("nickname")
		need(expected == old, 409, "Название изменилось на другом устройстве. Откройте его заново.")
	}
	if name == "" {
		run(t, "DELETE FROM device_names WHERE device=?", id)
	} else {
		run(t, "INSERT INTO device_names(device,nickname) VALUES(?,?) ON CONFLICT(device) DO UPDATE SET nickname=excluded.nickname", id, name)
	}
}

// The confirmation names a snapshot. If someone joined or left in the
// meantime, ask the client to show the new list instead of guessing.
func revokeOthers(t *sql.Tx, uid, current string, a D) int {
	ids, ok := a["ids"].([]any)
	need(ok && len(ids) > 0, 400, "Выберите устройства")
	targets := map[string]bool{}
	for _, raw := range ids {
		id, ok := raw.(string)
		need(ok && id != "" && !targets[id], 400, "Проверьте список устройств")
		targets[id] = true
	}
	const changed = "Список устройств изменился. Проверьте его ещё раз."
	const where = " WHERE uid=? AND id<>? AND host=0 AND expires>?"
	at := now()
	list := rows(t, "SELECT id FROM devices"+where, uid, current, at)
	need(len(list) == len(targets), 409, changed)
	for _, entry := range list {
		need(targets[entry.s("id")], 409, changed)
	}
	run(t, "DELETE FROM devices"+where, uid, current, at)
	return len(list)
}
