package main

import "database/sql"

// A personal theme can be partial. Validate changed fields with the
// portable theme rules, substituting a concrete color for inherited ink.
func validateStyleFields(fields map[string]any, global bool) {
	base := map[string]any{
		"background": "default", "bubbles": "neutral", "corners": float64(16), "density": "normal", "time": true,
		"pattern": "none", "intensity": float64(9), "ink": "#1ed760", "shape": "round", "font": "system",
	}
	for k, v := range fields {
		if k == "rainEffect" {
			_, flag := v.(bool)
			need(global && flag, 400, "Проверьте настройку эффекта")
			continue
		}
		if k == "ink" && v == "" {
			continue
		}
		base[k] = v
	}
	validateDesign(D{"design": base})
}

// Merge gestures in the same transaction as the preference write. Never
// use the client's entire snapshot to infer a deletion in a different room.
func applyStyleChanges(t *sql.Tx, u string, settings D, raw any) map[string]any {
	list, valid := raw.([]any)
	need(valid && len(list) > 0 && len(list) <= 128, 400, "Проверьте изменения оформления")
	style, _ := settings["chatStyle"].(map[string]any)
	if style == nil {
		style = map[string]any{}
	}
	rooms, _ := style["rooms"].(map[string]any)
	if rooms == nil {
		rooms = map[string]any{}
	}
	for _, entry := range list {
		change, valid := entry.(map[string]any)
		room, haveRoom := change["scope"].(string)
		fields, haveFields := change["values"].(map[string]any)
		replace, ok := change["replace"].(bool)
		need(valid && haveRoom && haveFields && (ok || change["replace"] == nil) && (len(fields) > 0 || (replace && room != "")), 400, "Проверьте действие с темой")
		validateStyleFields(fields, room == "")
		target := style
		if room != "" {
			need(room != u && one(t, "SELECT uid FROM members WHERE uid=? AND room=?", u, room).s("uid") == u, 403, "Беседа больше недоступна")
			target, _ = rooms[room].(map[string]any)
			if target == nil || replace {
				target = map[string]any{}
			}
			if len(fields) == 0 {
				delete(rooms, room)
			} else {
				rooms[room] = target
			}
		}
		for k, v := range fields {
			target[k] = v
		}
	}
	if len(rooms) == 0 {
		delete(style, "rooms")
	} else {
		style["rooms"] = rooms
	}
	need(len(js(style)) <= 32768, 400, "Слишком много настроек чатов")
	return style
}
