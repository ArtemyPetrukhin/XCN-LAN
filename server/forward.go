package main

import (
	"database/sql"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

// A receipt belongs to the whole transaction. Retrying after a lost response
// is safe even when the original was subsequently edited or removed.
func initForwarding(t *sql.Tx) {
	run(t, "CREATE TABLE IF NOT EXISTS forward_receipts(first_seq INTEGER PRIMARY KEY REFERENCES messages(seq) ON DELETE CASCADE,request_hash TEXT NOT NULL)")
}

// Each copy gets its own room-local, unguessable file handle. Immutable bytes
// share storage when possible. Old helpers and existing backup tools continue
// to understand each file without a pointer back into the source chat.
type forwardFiles []string

func (paths *forwardFiles) rollback() {
	for _, p := range *paths {
		_ = os.Remove(p)
	}
}

func (paths *forwardFiles) copyFile(from, to string, size int64, optional bool) {
	meta, err := os.Lstat(from)
	if optional && os.IsNotExist(err) {
		return
	}
	need(err == nil && meta.Mode().IsRegular() && (optional || meta.Size() == size), 410, "Вложение больше недоступно")
	if err = os.Link(from, to); err == nil {
		*paths = append(*paths, to)
		return
	}
	// Some external volumes do not support hard links.
	src, err := os.Open(from)
	must(err)
	defer src.Close()
	dst, err := os.OpenFile(to, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	must(err)
	*paths = append(*paths, to)
	defer dst.Close()
	n, err := io.Copy(dst, src)
	must(err)
	need(n == meta.Size(), 410, "Вложение изменилось")
	must(dst.Sync())
}

func (paths *forwardFiles) attach(t *sql.Tx, dir string, item D, room, uid string) {
	source := item.s("file")
	file := id(24)
	from := filepath.Join(dir, "files", source)
	to := filepath.Join(dir, "files", file)
	paths.copyFile(from, to, item.i("size"), false)
	if item.s("mime") == "image/heic" {
		paths.copyFile(from+".jpg", to+".jpg", 0, true)
	}
	run(t, "INSERT INTO files VALUES(?,?,?,?,?,?)", file, room, uid, item["filename"], item["mime"], item["size"])
	item["file"] = file
}

// Build an allowlisted snapshot from the database. Reply quotes, private
// notes, chat identifiers, reactions and the sender's vote must not travel
// with a copy. Re-forwarding a hidden author cannot undo their anonymity.
func forwardItem(t *sql.Tx, src D, u string) D {
	orig := parse(src.s("body"))
	need(!orig.b("deleted"), 410, "Одно из сообщений удалено")
	m := D{"forwarded": true, "frozen": true}
	author := src.s("uid")
	if orig.b("forwarded") {
		author = ""
		if !orig.b("edited") {
			author = orig.s("forwardAuthor")
		}
	} else if src.s("room") == u && orig.s("source") != "" && !orig.b("edited") {
		author = orig.s("author")
	}
	if author != "" {
		m["forwardAuthor"] = author
	}
	for _, key := range []string{"text", "rain", "sticker", "design"} {
		if v, ok := orig[key]; ok {
			m[key] = v
		}
	}
	if file := orig.s("file"); file != "" {
		// A saved copy is not a license to keep reading files after leaving.
		f := one(t, "SELECT f.id,f.name,f.mime,f.size FROM files f JOIN members m ON f.room=m.room AND m.uid=? WHERE f.id=?", u, file)
		need(fileID.MatchString(file) && f.s("id") == file, 403, "Нет доступа к вложению")
		m["file"], m["filename"], m["mime"], m["size"] = file, f["name"], f["mime"], f["size"]
	}
	if orig["options"] != nil {
		savePoll(m, orig, u)
		delete(m, "voters")
		delete(m, "expiresAt")
		m["myVotes"] = []int{}
		m["anonymous"], m["canChange"] = true, false
	}
	if list, ok := orig["tasks"].([]any); ok {
		tasks := []D{}
		for _, v := range list {
			task, _ := v.(map[string]any)
			tasks = append(tasks, D{"title": task["title"], "done": task["done"], "assignee": ""})
		}
		m["tasks"] = tasks
	}
	return m
}

func forwardSelection(t *sql.Tx, a D, u string) ([]D, string, string) {
	raw, ok := a["ids"].([]any)
	need(ok && len(raw) > 0 && len(raw) <= 20, 400, "Выберите от 1 до 20 сообщений")
	ids := make([]int64, len(raw))
	for i, v := range raw {
		ids[i] = threadSeq(v, false)
	}
	slices.Sort(ids)
	need(len(slices.Compact(ids)) == len(ids), 400, "Уберите повторы")
	src := rows(t, fields+"WHERE seq IN (SELECT value FROM json_each(?)) AND room IN(SELECT room FROM members WHERE uid=?) ORDER BY seq", js(ids), u)
	need(len(src) == len(ids), 403, "Нет доступа к выбранным сообщениям")
	room := src[0].s("room")
	items := make([]D, len(src))
	for i, row := range src {
		need(row.s("room") == room, 400, "Выберите сообщения одной беседы")
		items[i] = forwardItem(t, row, u)
	}
	return items, room, hash(js(D{"ids": ids, "items": items}))
}

func (s *Server) forward(t *sql.Tx, a, d D, paths *forwardFiles) D {
	u := d.s("uid")
	if a.s("op") == "forwardPreview" {
		items, _, stamp := forwardSelection(t, a, u)
		return D{"items": items, "stamp": stamp, "same": true}
	}
	cid, _ := a["cid"].(string)
	need(uploadUUID.MatchString(strings.ToLower(cid)), 400, "Нужен номер отправки")
	room, to := a.s("room"), a.s("to")
	need((room == "") != (to == ""), 400, "Выберите одну беседу или участника")
	if to != "" {
		room = s.command(t, D{"op": "chat", "ids": []any{to}}, d).s("id")
	}
	member := one(t, "SELECT r.kind FROM rooms r JOIN members m ON r.id=m.room WHERE r.id=? AND m.uid=?", room, u)
	need(member.s("kind") != "" && room != u, 403, "Получатель недоступен")
	fingerprint := hash(js(a))
	prior := one(t, "SELECT seq,room,request_hash FROM messages LEFT JOIN forward_receipts ON first_seq=seq WHERE uid=? AND cid=?", u, cid)
	if prior.i("seq") > 0 {
		need(prior.s("room") == room && prior.s("request_hash") == fingerprint, 409, "Содержимое отправки изменилось")
		return D{"seq": prior.i("seq"), "room": room, "same": true}
	}
	if member.s("kind") == "group" && room != "general" {
		ver, ok := a["rosterVersion"].(float64)
		need(ok && ver == float64(one(t, "SELECT revision FROM group_rosters WHERE roster_room=?", room).i("revision")), 409, "Состав группы изменился. Проверьте получателя.")
	}
	for _, field := range []string{"hideAuthor", "silent"} {
		if value, present := a[field]; present {
			_, ok := value.(bool)
			need(ok, 400, "Проверьте параметры пересылки")
		}
	}
	if v, ok := a["comment"]; ok {
		_, valid := v.(string)
		need(valid && utf8.RuneCountInString(a.s("comment")) <= 1000, 400, "Комментарий до 1000 символов")
	}
	items, source, stamp := forwardSelection(t, a, u)
	need(source != room, 400, "Выберите другую беседу")
	need(stamp == a.s("stamp"), 409, "Сообщение изменилось. Проверьте предпросмотр.")
	rev := one(t, "UPDATE hub SET rev=rev+1 RETURNING rev").i("rev")
	if note := a.s("comment"); note != "" {
		comment := D{"text": note}
		updateMentions(t, comment, room)
		items = append(items, comment)
	}
	var first int64
	for i, m := range items {
		if a.b("hideAuthor") {
			delete(m, "forwardAuthor")
		}
		if m.s("file") != "" {
			paths.attach(t, s.Dir, m, room, u)
		}
		m["silent"], m["time"] = a.b("silent"), time.Now().UTC().Format(time.RFC3339Nano)
		clientID := cid
		if i > 0 {
			clientID = uuid()
		}
		seq, err := run(t, "INSERT INTO messages(room,uid,cid,rev,body) VALUES(?,?,?,?,?)", room, u, clientID, rev, js(m)).LastInsertId()
		must(err)
		if i == 0 {
			first = seq
		}
	}
	run(t, "INSERT INTO forward_receipts VALUES(?,?)", first, fingerprint)
	return D{"room": room, "seq": first}
}
