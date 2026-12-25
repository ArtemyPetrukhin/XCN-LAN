package main

import (
	"database/sql"
	"regexp"
	"strings"
)

// Resolve names on the server, only against the membership of this chat.
// Consume the entire token so an overlong nick never matches a prefix.
var tag = regexp.MustCompile(`(?:^|[^\pL\pN_@])@([\pL0-9_.-]+)`)

func updateMentions(t *sql.Tx, m D, room string) {
	delete(m, "mentions")
	if m["design"] != nil || m["sticker"] != nil || m["options"] != nil {
		return
	}
	matches := tag.FindAllStringSubmatch(m.s("text"), -1)
	if len(matches) == 0 {
		return
	}
	people := map[string]string{}
	for _, p := range rows(t, "SELECT id,nick FROM users JOIN members ON users.id=members.uid WHERE room=?", room) {
		people[p.s("nick")] = p.s("id")
	}
	var ids []string
	seen := map[string]bool{}
	for _, match := range matches {
		nick := strings.ToLower(match[1])
		uid := people[nick]
		if uid == "" {
			uid = people[strings.TrimRight(nick, ".")]
		}
		if uid != "" && !seen[uid] {
			ids = append(ids, uid)
			seen[uid] = true
		}
	}
	if len(ids) > 0 {
		m["mentions"] = ids
	}
}

// Caller has already checked membership. Paging uses the same stable seq as history.
func mediaHistory(t *sql.Tx, a D, user, room string) D {
	before := a.i("before")
	if before <= 0 {
		before = 1 << 62
	}
	filter := a.s("filter")
	need(filter == "" || filter == "video" || filter == "audio" || filter == "file" || filter == "photo", 400, "Неизвестный фильтр вложений")
	result := []D{}
	for len(result) < 100 {
		list := rows(t, fields+"WHERE room=? AND seq<? AND json_extract(body,'$.file') IS NOT NULL ORDER BY seq DESC LIMIT 100", room, before)
		for _, item := range unpack(list, user) {
			before = item.i("seq")
			category, _, _ := strings.Cut(item.s("mime"), "/")
			switch category {
			case "image":
				category = "photo"
			case "audio", "video":
			default:
				category = "file"
			}
			if filter == "" || category == filter {
				result = append(result, item)
				if len(result) == 100 {
					break
				}
			}
		}
		if len(list) < 100 {
			break
		}
	}
	return D{"messages": result}
}
