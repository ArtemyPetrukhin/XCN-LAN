package main

import (
	"bytes"
	"database/sql"
	"encoding/base64"
	"image/jpeg"
	"strings"
)

const avatarPrefix = "data:image/jpeg;base64,"

// Both clients send a small JPEG. Reject oversized dimensions before
// decoding the pixels and never copy another data URI into the roster.
func validateAvatar(value any) string {
	data, ok := value.(string)
	need(ok, 400, "Выберите фотографию")
	if data == "" {
		return ""
	}
	need(len(data) < 165000, 400, "Выберите фото меньшего размера")
	payload, ok := strings.CutPrefix(data, avatarPrefix)
	need(ok && !strings.ContainsAny(payload, "\r\n"), 400, "Выберите фотографию в формате JPEG")
	raw, err := base64.StdEncoding.Strict().DecodeString(payload)
	need(err == nil, 400, "Фотография повреждена")
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(raw))
	need(err == nil && cfg.Width > 0 && cfg.Height > 0 && cfg.Width <= 512 && cfg.Height <= 512, 400, "Выберите фотографию до 512 × 512 пикселей")
	_, err = jpeg.Decode(bytes.NewReader(raw))
	need(err == nil, 400, "Фотография повреждена")
	return data
}

func avatarVersion(data string) string {
	if data == "" {
		return ""
	}
	return hash(data)[:32]
}

// Only the versions stay in server memory. Populate them on demand after
// every restart so a rollback to an older helper is transparent. Access
// runs under s.mu, and a write updates this index only after commit.
func (s *Server) profileRoster(t *sql.Tx, a, settings D) []D {
	if a.i("avatars") != 1 {
		return rows(t, "SELECT id,name,nick,json_extract(settings,'$.avatar') avatar FROM users ORDER BY name")
	}
	delete(settings, "avatar")
	known, _ := a["knownAvatars"].(map[string]any)
	users := rows(t, "SELECT id,name,nick FROM users ORDER BY name")
	// SQLite changes data_version for writes by a different connection.
	epoch := one(t, "PRAGMA data_version").i("data_version")
	if s.avatarVersions == nil || epoch != s.avatarEpoch {
		s.avatarEpoch = epoch
		s.avatarVersions = make(map[string]string)
	}
	needPhoto := make(map[string]D)
	var ids []string
	for _, user := range users {
		uid := user.s("id")
		if version, loaded := s.avatarVersions[uid]; loaded {
			if version == "" {
				continue
			}
			if cached, ok := known[uid].(string); ok && cached == version {
				user["avatarVersion"] = version
				continue
			}
		}
		needPhoto[uid] = user
		ids = append(ids, uid)
	}
	if len(ids) > 0 {
		// IDs come from the authorised roster, never from the request map.
		for _, row := range rows(t, "SELECT id,json_extract(settings,'$.avatar') avatar FROM users WHERE id IN (SELECT value FROM json_each(?))", js(ids)) {
			uid := row.s("id")
			data, _ := row["avatar"].(string)
			version := avatarVersion(data)
			s.avatarVersions[uid] = version
			if version != "" {
				user := needPhoto[uid]
				user["avatarVersion"] = version
				if prev, ok := known[uid].(string); !ok || prev != version {
					user["avatar"] = data
				}
			}
		}
	}
	return users
}
