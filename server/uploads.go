package main

import (
	"database/sql"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
)

var uploadUUID = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
var fileID = regexp.MustCompile("^[0-9a-f]{48}$")

// A helper restart rotates the organizer's bearer token, but does not turn
// their Mac into a new client. Paired clients always retain separate scopes.
func uploadDevice(d D) string {
	if d.i("host") == 1 {
		return "host-" + d.s("uid")
	}
	return d.s("id")
}

func initUploads(t *sql.Tx) []D {
	// The receipt belongs to the insert itself. A rollback to an earlier
	// helper can also publish an already uploaded file, then delete its
	// message. That must not turn it back into a cancellable attachment.
	run(t, `CREATE TABLE IF NOT EXISTS upload_attempts(
 device TEXT NOT NULL,ticket TEXT NOT NULL,file TEXT NOT NULL,digest TEXT NOT NULL,
 state TEXT NOT NULL,stamp INTEGER NOT NULL,PRIMARY KEY(device,ticket));
 CREATE TABLE IF NOT EXISTS upload_parts(file TEXT PRIMARY KEY);
 CREATE INDEX IF NOT EXISTS attempt_file ON upload_attempts(file) WHERE file<>'';
 CREATE INDEX IF NOT EXISTS message_file ON messages(json_extract(body,'$.file'))
 WHERE json_extract(body,'$.file') IS NOT NULL;
 CREATE TRIGGER IF NOT EXISTS upload_published AFTER INSERT ON messages
 WHEN json_extract(NEW.body,'$.file') IS NOT NULL
 BEGIN
   UPDATE upload_attempts SET file='',digest='',state='sent',stamp=unixepoch()
   WHERE file<>'' AND file=json_extract(NEW.body,'$.file') AND state='ready';
 END`)
	// Never expire an attachment: the sender may have kept it queued offline.
	// Only terminal receipts with no remaining disk operation are short-lived.
	run(t, "DELETE FROM upload_attempts WHERE file='' AND stamp<?", now()-7*86400)
	return rows(t, `SELECT file,0 AS part FROM upload_attempts WHERE state='cancelled' AND file<>''
 UNION ALL SELECT file,1 AS part FROM upload_parts`)
}

// Backups run in a separate process. Once a backup has taken its SQLite
// snapshot it must still be able to copy all of the files in that snapshot.
// Always wait for this lock outside both SQLite transactions and the chat mutex.
func lockFiles(dir string, mode int) *os.File {
	f, err := os.Open(filepath.Join(dir, "files"))
	must(err)
	for {
		err = syscall.Flock(int(f.Fd()), mode)
		if !errors.Is(err, syscall.EINTR) {
			break
		}
	}
	if err != nil {
		f.Close()
		must(err)
	}
	return f
}

func (s *Server) removeUnpublished(fid string, part bool) error {
	if !fileID.MatchString(fid) {
		return errors.New("invalid cancelled upload")
	}
	// An incomplete stream has never been visible in a backup.
	if !part {
		defer lockFiles(s.Dir, syscall.LOCK_EX).Close()
	}
	registered := "SELECT 1 FROM upload_attempts WHERE state='cancelled' AND file=?"
	if part {
		registered = "SELECT 1 FROM upload_parts WHERE file=?"
	}
	var ok bool
	err := s.db.QueryRow(`SELECT EXISTS(`+registered+`)
 AND NOT EXISTS(SELECT 1 FROM files WHERE id=?)
 AND NOT EXISTS(SELECT 1 FROM messages WHERE json_extract(body,'$.file')=?)`, fid, fid, fid).Scan(&ok)
	if err != nil || !ok {
		return err
	}
	for _, ext := range []string{".jpg", ""} {
		path := filepath.Join(s.Dir, "files", fid+ext)
		info, statErr := os.Lstat(path)
		if os.IsNotExist(statErr) {
			continue
		}
		if statErr != nil || !info.Mode().IsRegular() {
			return errors.New("unexpected upload on disk")
		}
		err = os.Remove(path)
		if err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	if part {
		_, err = s.db.Exec("DELETE FROM upload_parts WHERE file=?", fid)
	} else {
		_, err = s.db.Exec("UPDATE upload_attempts SET file='' WHERE file=? AND state='cancelled'", fid)
	}
	return err
}

// Cancellation and send contend for the same SQLite transaction. If the
// request body is still arriving, the cancelled ticket blocks its commit.
// Never accept a file ID or path from the caller as a deletion target.
func (s *Server) cancelUpload(w http.ResponseWriter, r *http.Request, key string, a D) {
	t, err := s.db.Begin()
	must(err)
	defer t.Rollback()
	d := auth(t, key)
	checkDevice(w, r, d.s("id"))
	device, ticket := uploadDevice(d), strings.ToLower(a.s("ticket"))
	need(uploadUUID.MatchString(ticket), 400, "Неверный номер загрузки")
	previous := one(t, "SELECT file,state FROM upload_attempts WHERE device=? AND ticket=?", device, ticket)
	fid := previous.s("file")
	switch previous.s("state") {
	case "sent":
		reply(w, D{"cancelled": false})
		return
	case "ready":
		// Also protect files published by an older helper that didn't track tickets.
		result := run(t, `DELETE FROM files WHERE id=? AND uid=?
 AND NOT EXISTS(SELECT 1 FROM messages WHERE json_extract(body,'$.file')=?)`, fid, d.s("uid"), fid)
		n, err := result.RowsAffected()
		must(err)
		if n != 1 {
			reply(w, D{"cancelled": false})
			return
		}
		run(t, "UPDATE upload_attempts SET state='cancelled',digest='',stamp=? WHERE device=? AND ticket=?", now(), device, ticket)
	case "cancelled":
		// Resume an interrupted unlink or acknowledge a repeated cancellation.
	default:
		run(t, "INSERT INTO upload_attempts VALUES(?,?,'','','cancelled',?)", device, ticket, now())
	}
	must(t.Commit())
	if fid != "" {
		need(s.removeUnpublished(fid, false) == nil, 503, "Загрузка отменена. Сервер повторит удаление файла")
	}
	reply(w, D{"cancelled": true})
}
