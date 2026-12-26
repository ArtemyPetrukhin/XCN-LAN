package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"
)

var filenameBad = regexp.MustCompile(`[[:cntrl:]/\\:\x{202e}]`)

const limit = 50 << 20

// Older uploads may have generic MIME types (MP3 without ID3, FLAC, Opus).
// Restrict fallbacks to a fixed set of audio types. Never inline arbitrary input.
func audioMIME(detected, name string, voice bool) string {
	ext := strings.ToLower(filepath.Ext(name))
	if detected == "video/webm" && (voice || strings.HasPrefix(name, "Голосовое.")) {
		return "audio/webm"
	}
	if detected == "video/mp4" && (voice || ext == ".m4a" || ext == ".m4b") {
		return "audio/mp4"
	}
	if detected != "application/octet-stream" && detected != "application/ogg" && detected != "audio/mp4" {
		return detected
	}
	switch ext {
	case ".mp3":
		return "audio/mpeg"
	case ".opus", ".oga", ".ogg":
		return "audio/ogg"
	case ".m4a", ".m4b":
		return "audio/mp4"
	case ".wav":
		return "audio/wav"
	case ".flac":
		return "audio/flac"
	case ".aac":
		return "audio/aac"
	case ".weba":
		return "audio/webm"
	}
	return detected
}

func (s *Server) upload(w http.ResponseWriter, r *http.Request, key string) {
	u := s.requestUser(w, r, key)
	ticket := strings.ToLower(r.Header.Get("X-XCN-Upload"))
	need(ticket == "" || uploadUUID.MatchString(ticket), 400, "Неверный номер загрузки")
	room := r.URL.Query().Get("room")
	need(s.allowed(u, room, false), 403, "Чат недоступен")
	name := filenameBad.ReplaceAllString(filepath.Base(r.URL.Query().Get("name")), "_")
	need(len(name) > 0 && name != "." && name != ".." && len(name) < 500, 400, "Проверьте имя файла")
	need(r.ContentLength <= limit, 413, "Максимум 50 МБ")
	fid := id(24)
	path := filepath.Join(s.Dir, "files", fid)
	f, e := os.OpenFile(path, os.O_RDWR|os.O_CREATE|os.O_EXCL, 0600)
	must(e)
	registered, saved := false, false
	defer func() {
		f.Close()
		if !registered {
			os.Remove(path) // Our empty, exclusively created file.
		} else if !saved {
			_ = s.removeUnpublished(fid, true)
		}
	}()
	// If the helper stops mid-stream (including a hard kill), the next
	// launch can recognize its own partial file without scanning user data.
	_, e = s.db.Exec("INSERT INTO upload_parts VALUES(?)", fid)
	must(e)
	registered = true
	h := sha256.New()
	n, e := io.Copy(io.MultiWriter(f, h), io.LimitReader(r.Body, limit+1))
	must(e)
	need(n <= limit && n > 0, 413, "Файл пуст или больше 50 МБ")
	must(f.Sync())
	buf := make([]byte, 512)
	k, _ := f.ReadAt(buf, 0)
	typ := http.DetectContentType(buf[:k])
	if k > 12 && strings.Contains("ftypheic ftypheix ftypmif1", string(buf[4:12])) && string(buf[4:8]) == "ftyp" {
		typ = "image/heic"
		ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
		defer cancel()
		exec.CommandContext(ctx, "/usr/bin/sips", "-s", "format", "jpeg", "-Z", "1600", path, "--out", path+".jpg").Run()
	}
	typ = audioMIME(typ, name, strings.HasPrefix(r.Header.Get("Content-Type"), "audio/"))
	t, e := s.db.Begin()
	must(e)
	defer t.Rollback()
	d := auth(t, key)
	need(one(t, "SELECT uid FROM members WHERE uid=? AND room=?", u, room).s("uid") == u, 403, "Чат недоступен")
	if ticket != "" {
		device := uploadDevice(d)
		sum := fmt.Sprintf("%x", h.Sum(nil))
		prior := one(t, `SELECT a.state,a.digest,f.* FROM upload_attempts a
 LEFT JOIN files f ON a.file=f.id WHERE a.device=? AND a.ticket=?`, device, ticket)
		if prior.s("state") != "" {
			need(prior.s("state") == "ready", 409, "Загрузка уже завершена или отменена")
			need(prior.s("uid") == u && prior.s("room") == room && text(prior["name"]) == name && prior.i("size") == n && prior.s("digest") == sum,
				409, "Файл изменился. Выберите его заново")
			reply(w, D{"file": prior.s("id"), "mime": prior.s("mime"), "size": n})
			return
		}
		run(t, "INSERT INTO upload_attempts VALUES(?,?,?,?,'ready',?)", device, ticket, fid, sum, now())
	}
	run(t, "INSERT INTO files VALUES(?,?,?,?,?,?)", fid, room, u, name, typ, n)
	run(t, "DELETE FROM upload_parts WHERE file=?", fid)
	must(t.Commit())
	saved = true
	reply(w, D{"file": fid, "mime": typ, "size": n})
}
func (s *Server) file(w http.ResponseWriter, r *http.Request, key string) {
	fid := strings.TrimPrefix(r.URL.Path, "/api/v1/file/")
	authorized := func() (string, string) {
		u := s.requestUser(w, r, key)
		var name, typ string
		err := s.db.QueryRow(`SELECT name,mime FROM files WHERE id=? AND room IN (SELECT room FROM members WHERE uid=?) AND
 (uid=? OR EXISTS(SELECT 1 FROM messages WHERE room IN (SELECT room FROM members WHERE uid=?) AND json_extract(body,'$.file')=files.id))`, fid, u, u, u).Scan(&name, &typ)
		need(err == nil, 403, "Вложение недоступно")
		return name, typ
	}
	name, typ := authorized()
	var thumb []byte
	path := filepath.Join(s.Dir, "files", fid)
	typ = audioMIME(typ, name, false)
	disp := "attachment"
	if r.URL.Query().Has("preview") {
		if typ == "image/heic" {
			if _, e := os.Stat(path + ".jpg"); e == nil {
				typ = "image/jpeg"
				path += ".jpg"
			}
		}
		if (strings.HasPrefix(typ, "image/") && typ != "image/svg+xml") || strings.HasPrefix(typ, "audio/") || strings.HasPrefix(typ, "video/") {
			disp = "inline"
		}
	}
	if disp == "inline" && r.URL.Query().Has("thumb") && strings.HasPrefix(typ, "image/") {
		thumb = s.thumbnails.get(r.Context(), fid, path, typ)
		if r.Context().Err() != nil {
			return
		}
		// A queue or an image decode can outlive a session or membership.
		authorized()
	}
	if disp != "inline" {
		typ = "application/octet-stream"
	}
	w.Header().Set("Content-Type", typ)
	w.Header().Set("Content-Disposition", mime.FormatMediaType(disp, map[string]string{"filename": name}))
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	if len(thumb) > 0 {
		http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(thumb))
		return
	}
	http.ServeFile(w, r, path)
}
func openDB(path string) *sql.DB {
	u := url.URL{Scheme: "file", Path: path, RawQuery: "mode=ro&_busy_timeout=5000"}
	db, e := sql.Open("sqlite3", u.String())
	must(e)
	return db
}
func digest(path string) string {
	f, e := os.Open(path)
	must(e)
	defer f.Close()
	h := sha256.New()
	_, e = io.Copy(h, f)
	must(e)
	return fmt.Sprintf("%x", h.Sum(nil))
}
func clone(src, to string) {
	a, e := os.Open(src)
	must(e)
	defer a.Close()
	b, e := os.OpenFile(to, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	must(e)
	defer b.Close()
	_, e = io.Copy(b, a)
	must(e)
	must(b.Sync())
}
func snapshot(src, to string, restoreMode bool) {
	must(os.Mkdir(to, 0700))
	must(os.Mkdir(filepath.Join(to, "files"), 0700))
	fromDB := filepath.Join(src, "space.db")
	dest := filepath.Join(to, "space.db")
	sum := D{}
	if restoreMode {
		b, e := os.ReadFile(filepath.Join(src, "checksums.json"))
		must(e)
		sum = parse(string(b))
		clone(fromDB, dest)
		need(sum.s("space.db") == digest(dest), 400, "Контрольная сумма базы не совпала")
	} else {
		defer lockFiles(src, syscall.LOCK_SH).Close()
		db := openDB(fromDB)
		defer db.Close()
		_, e := db.Exec("VACUUM INTO ?", dest)
		must(e)
		clean, e := sql.Open("sqlite3", dest)
		must(e)
		var queued int
		must(clean.QueryRow("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='scheduled'").Scan(&queued))
		if queued > 0 {
			_, e = clean.Exec(pauseRestored)
			must(e)
		}
		_, e = clean.Exec(`DELETE FROM devices;
 DROP TABLE IF EXISTS device_names;
 DROP TRIGGER IF EXISTS upload_published;
 DROP TABLE IF EXISTS upload_attempts;
 DROP TABLE IF EXISTS upload_parts;
 VACUUM`)
		must(e)
		must(clean.Close())
		sum["space.db"] = digest(dest)
	}
	db := openDB(dest)
	defer db.Close()
	var check string
	must(db.QueryRow("PRAGMA integrity_check").Scan(&check))
	need(check == "ok", 400, "База повреждена")
	rows, e := db.Query("SELECT id,size FROM files")
	must(e)
	defer rows.Close()
	for rows.Next() {
		var fid string
		var size int64
		must(rows.Scan(&fid, &size))
		need(fileID.MatchString(fid), 400, "Ошибка ID")
		for _, ext := range []string{"", ".jpg"} {
			rel := "files/" + fid + ext
			path := filepath.Join(src, rel)
			info, e := os.Lstat(path)
			if ext != "" && os.IsNotExist(e) && sum.s(rel) == "" {
				continue
			}
			must(e)
			need(info.Mode().IsRegular() && (ext != "" || info.Size() == size), 400, "Файл повреждён")
			target := filepath.Join(to, rel)
			clone(path, target)
			h := digest(target)
			if restoreMode {
				need(h == sum.s(rel), 400, "Контрольная сумма файла не совпала")
			} else {
				sum[rel] = h
			}
		}
	}
	must(rows.Err())
	must(os.WriteFile(filepath.Join(to, "checksums.json"), []byte(js(sum)), 0600))
}
