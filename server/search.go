package main

import (
	"database/sql"
	"net/http"
	"strings"
)

// Large scans must not hold the command mutex or the only writer connection.
// Each read-only connection sees a WAL snapshot. Recheck membership and the
// session against a fresh snapshot before returning any text to the caller.
func (s *Server) readPage(w http.ResponseWriter, r *http.Request, key string, a D) D {
	ctx := r.Context()
	room := a.s("room")
	global := a.s("op") == "searchAll"
	conn, err := s.readers.Conn(ctx)
	must(err)
	defer conn.Close()
	access := func(t *sql.Tx) (string, int64) {
		device := auth(t, key)
		checkDevice(w, r, device.s("id"))
		uid := device.s("uid")
		if !global {
			need(one(t, "SELECT uid FROM members WHERE room=? AND uid=?", room, uid).s("uid") == uid, 403, "Нет доступа к беседе")
		}
		return uid, one(t, "SELECT rev FROM hub").i("rev")
	}
	t, err := conn.BeginTx(ctx, nil)
	must(err)
	defer t.Rollback()
	viewer, rev := access(t)
	var page D
	around := a.s("op") == "around"
	if around {
		page = aroundMessage(t, a, room, viewer)
	} else {
		page = searchPage(t, a, room, viewer, nil)
	}
	must(t.Commit())
	current, err := conn.BeginTx(ctx, nil)
	must(err)
	defer current.Rollback()
	uid, latest := access(current)
	need(uid == viewer, 401, "Сессия изменилась")
	if a.s("op") == "calendar" {
		if latest != rev {
			page = searchPage(current, a, room, uid, nil)
		}
	} else if around && latest != rev {
		page = aroundMessage(current, a, room, uid)
	} else if messages := page["messages"].([]D); !around && (global || latest != rev) && len(messages) != 0 {
		// Membership changes do not increment hub.rev. Always recheck every
		// global hit against the caller's current rooms in a fresh snapshot.
		ids := make([]int64, 0, len(messages))
		for _, m := range messages {
			ids = append(ids, m.i("seq"))
		}
		updated := searchPage(current, a, room, uid, ids)["messages"].([]D)
		page["messages"] = updated
		if len(updated) == 0 && page.b("more") {
			// No result survived to serve as a legal "before" cursor.
			page = searchPage(current, a, room, uid, nil)
		}
	}
	if around {
		page["cursor"] = latest
	}
	must(current.Commit())
	if global {
		page["messages"] = globalPreviews(page["messages"].([]D), uid, strings.ToLower(a.s("query")))
	}
	return page
}

// A single room has already passed the membership check. Cross-room pages
// pin the authenticated viewer in the SQL predicate on every scan.
func searchPage(t *sql.Tx, a D, room, viewer string, only []int64) D {
	for _, key := range []string{"query", "author", "filter", "collection"} {
		if raw, present := a[key]; present {
			_, valid := raw.(string)
			need(valid, 400, "Проверьте параметры поиска")
		}
	}
	before := int64(0)
	if raw, ok := a["before"]; ok {
		before = threadSeq(raw, true)
	}
	if before == 0 {
		before = 1 << 62
	}
	query := strings.ToLower(a.s("query"))
	author, collection, filter := a.s("author"), a.s("collection"), a.s("filter")
	need(len(author) <= 128 && len(collection) <= 200 && len(query) <= 48000, 400, "Слишком длинный запрос")
	where := "WHERE room=? AND seq<? AND json_extract(body,'$.deleted') IS NULL"
	args := []any{room, before}
	global := a.s("op") == "searchAll"
	limit := 100
	if global {
		for _, key := range []string{"thread", "room", "collection"} {
			_, present := a[key]
			need(!present, 400, "Уточните параметры общего поиска")
		}
		need(strings.TrimSpace(query) != "", 400, "Введите запрос")
		limit = 30
		where = "WHERE EXISTS (SELECT 1 FROM members WHERE uid=? AND room=messages.room) AND seq<? AND json_extract(body,'$.deleted') IS NULL"
		args[0] = viewer
	}
	edges := dateBounds(a)
	if len(edges) > 0 {
		where += " AND " + messageClock + ">=? AND " + messageClock + "<?"
		args = append(args, edges[0], edges[len(edges)-1])
	}
	if only != nil {
		where += " AND seq IN (SELECT value FROM json_each(?))"
		args = append(args, js(only))
	}
	if raw, ok := a["thread"]; ok {
		need(room != viewer, 403, "В Избранном нет обсуждений")
		root := threadSeq(raw, false)
		rootMessage(t, room, root, viewer)
		where += " AND seq>? AND json_extract(body,'$.thread')=?"
		args = append(args, root, root)
	}
	if author != "" {
		// Departed authors' existing messages remain in the room history.
		// Never look up the author in another room or disclose their membership.
		if global {
			where += " AND (CASE WHEN room=? THEN coalesce(json_extract(body,'$.author'),uid) ELSE uid END)=?"
			args = append(args, viewer)
		} else if room == viewer {
			where += " AND coalesce(json_extract(body,'$.author'),uid)=?"
		} else {
			where += " AND uid=?"
		}
		args = append(args, author)
	}
	if collection != "" {
		need(room == viewer, 400, "Подборки доступны в Избранном")
		where += " AND json_extract(body,'$.collection')=?"
		args = append(args, collection)
	}
	switch filter {
	case "":
	case "mentioned":
		where += " AND EXISTS (SELECT 1 FROM json_each(messages.body,'$.mentions') WHERE value=?)"
		args = append(args, viewer)
	case "comments":
		where += " AND json_extract(body,'$.thread') IS NOT NULL"
	case "tasks":
		where += " AND json_extract(body,'$.tasks') IS NOT NULL"
	case "polls":
		where += " AND json_extract(body,'$.options') IS NOT NULL"
	case "pinned":
		where += " AND json_extract(body,'$.pin')=1"
	case "media", "files", "audio":
		where += " AND json_extract(body,'$.file') IS NOT NULL"
	case "links":
	default:
		need(false, 400, "Неизвестный фильтр поиска")
	}
	if a.s("op") == "calendar" {
		return calendarPage(t, where, args, edges, filter, query)
	}
	const batch = 150
	args = append(args, batch)
	found := []D{}
	for {
		list := unpack(rows(t, fields+where+" ORDER BY seq DESC LIMIT ?", args...), viewer)
		for _, m := range list {
			args[1] = m.i("seq")
			if !searchMatches(m, filter, query) {
				continue
			}
			// Look ahead one match so an exact multiple of the limit never sends
			// the client to an empty page.
			if len(found) == limit {
				return D{"messages": found, "more": true}
			}
			found = append(found, m)
		}
		if len(list) < batch {
			return D{"messages": found, "more": false}
		}
	}
}

func searchMatches(m D, filter, query string) bool {
	switch filter {
	case "media", "files", "audio":
		kind, _, _ := strings.Cut(m.s("mime"), "/")
		media := kind == "image" || kind == "video" || kind == "audio"
		if filter == "media" && !media || filter == "files" && media || filter == "audio" && kind != "audio" {
			return false
		}
	case "links":
		body := strings.ToLower(m.s("text"))
		if !strings.Contains(body, "https://") && !strings.Contains(body, "http://") {
			return false
		}
	}
	if query == "" {
		return true
	}
	_, field := matchContent(m, query)
	return field != ""
}

func matchContent(m D, query string) (string, string) {
	for _, key := range []string{"text", "filename"} {
		if value := m.s(key); strings.Contains(strings.ToLower(value), query) {
			return value, key
		}
	}
	if title := matchingTaskTitle(m, query); title != "" {
		return title, "task"
	}
	options, _ := m["options"].([]any)
	for _, value := range options {
		if title, ok := value.(string); ok && strings.Contains(strings.ToLower(title), query) {
			return title, "option"
		}
	}
	return "", ""
}
