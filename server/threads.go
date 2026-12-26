package main

import (
	"database/sql"
	"strings"
	"unicode/utf8"
)

// Incoming sequence numbers must be integers representable by the JSON client.
func threadSeq(raw any, allowZero bool) int64 {
	value, ok := raw.(float64)
	need(ok && (value > 0 || allowZero && value == 0) && value <= 1<<53-1 && float64(int64(value)) == value, 400, "Проверьте номер сообщения")
	return int64(value)
}

func rootMessage(t *sql.Tx, room string, seq int64, viewer string) D {
	messages := rows(t, fields+"WHERE room=? AND seq=?", room, seq)
	need(len(messages) == 1, 404, "Исходное сообщение не найдено")
	root := unpack(messages, viewer)[0]
	need(root["thread"] == nil, 400, "Вложенные обсуждения недоступны")
	return root
}

func attachThread(t *sql.Tx, a, m D, room, viewer string) {
	var rootSeq int64
	if raw, present := a["thread"]; present {
		need(room != viewer, 403, "В Избранном нет обсуждений")
		rootSeq = threadSeq(raw, false)
		root := rootMessage(t, room, rootSeq, viewer)
		need(!root.b("deleted"), 410, "Исходное сообщение удалено")
		m["thread"] = rootSeq
	}
	var reply int64
	if raw, present := a["reply"]; present {
		reply = threadSeq(raw, true)
	}
	raw, selected := a["quoteText"]
	if reply == 0 {
		need(!selected, 400, "Выберите сообщение для цитаты")
		return
	}
	source := one(t, "SELECT uid,body FROM messages WHERE room=? AND seq=?", room, reply)
	need(source.s("uid") != "", 400, "Нет исходного сообщения")
	original := parse(source.s("body"))
	need(!original.b("deleted"), 410, "Исходное сообщение удалено")
	need(rootSeq == 0 || reply == rootSeq || original.i("thread") == rootSeq, 400, "Ответ относится к другому обсуждению")
	text, _ := original["text"].(string)
	if text == "" {
		text, _ = original["filename"].(string)
	}
	if selected {
		quote, ok := raw.(string)
		need(ok && strings.TrimSpace(quote) != "" && utf8.RuneCountInString(quote) <= 500, 400, "Выберите фрагмент до 500 символов")
		need(strings.Contains(text, quote), 400, "Такой цитаты в сообщении нет")
		m["quote"] = quote
	} else {
		runes := []rune(strings.TrimSpace(text))
		m["quote"] = string(runes[:min(180, len(runes))])
	}
	m["reply"], m["author"] = reply, source["uid"]
}

// Each comment and its counter share a transaction and a revision. Retries
// matched by cid return before this update.
func changeCommentCount(t *sql.Tx, room string, root, rev int64, change int) {
	run(t, `UPDATE messages SET rev=?,
 body=json_set(body,'$.comments',max(0,coalesce(json_extract(body,'$.comments'),0)+?))
 WHERE room=? AND seq=?`, rev, change, room, root)
}

// Called after membership has been checked. When a root is removed, the
// author's text is erased, but other people's comments remain readable.
func threadHistory(t *sql.Tx, a D, room, viewer string) D {
	need(room != viewer, 403, "В Избранном нет обсуждений")
	seq := threadSeq(a["seq"], false)
	root := rootMessage(t, room, seq, viewer)
	var before int64
	if raw, present := a["before"]; present {
		before = threadSeq(raw, true)
	}
	if before == 0 {
		before = 1 << 62
	}
	list := rows(t, fields+`WHERE room=? AND seq>? AND seq<?
 AND json_extract(body,'$.thread')=? AND json_extract(body,'$.deleted') IS NULL
 ORDER BY seq DESC LIMIT 100`, room, seq, before, seq)
	return D{"root": root, "messages": unpack(list, viewer)}
}

// A busy discussion may push its own root out of the most recent page. Send
// missing roots as context without moving the ordinary history cursor past
// intervening messages. Use the same privacy projection as sync and search.
func includeThreadRoots(t *sql.Tx, list []D, viewer string) []D {
	missing := make(map[int64]string)
	for _, m := range list {
		if parent := m.i("thread"); parent > 0 {
			missing[parent] = m.s("room")
		}
	}
	for _, m := range list {
		delete(missing, m.i("seq"))
	}
	if len(missing) == 0 {
		return list
	}
	ids := make([]int64, 0, len(missing))
	for seq := range missing {
		ids = append(ids, seq)
	}
	roots := rows(t, fields+`WHERE seq IN (SELECT value FROM json_each(?))
 AND room IN (SELECT room FROM members WHERE uid=?) ORDER BY seq DESC`, js(ids), viewer)
	for _, root := range unpack(roots, viewer) {
		if missing[root.i("seq")] == root.s("room") && root["thread"] == nil {
			root["contextOnly"] = true
			list = append(list, root)
		}
	}
	return list
}

func roomPage(t *sql.Tx, room, viewer string, before int64) []D {
	if before <= 0 {
		before = 1 << 62
	}
	page := rows(t, fields+"WHERE room=? AND seq<? ORDER BY seq DESC LIMIT 60", room, before)
	return includeThreadRoots(t, unpack(page, viewer), viewer)
}

func syncChanges(t *sql.Tx, viewer string, since int64) []D {
	// This path is limited to the last 1000 revisions. Selecting by room
	// instead scans each participant's entire history on every socket event.
	list := unpack(rows(t, fields+"INDEXED BY delta WHERE rev>? AND room IN (SELECT room FROM members WHERE uid=?)", since, viewer), viewer)
	list = includeThreadRoots(t, list, viewer)
	// An old root with a newly changed count is also outside the regular page.
	first := map[string]int64{}
	for _, m := range list {
		room := m.s("room")
		if _, ok := first[room]; !ok {
			first[room] = one(t, "SELECT seq FROM messages WHERE room=? ORDER BY seq DESC LIMIT 1 OFFSET 59", room).i("seq")
		}
		if m.i("seq") < first[room] {
			m["contextOnly"] = true
		} else {
			delete(m, "contextOnly")
		}
	}
	return list
}
