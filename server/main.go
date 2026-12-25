package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"database/sql"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	_ "github.com/mattn/go-sqlite3"
)

//go:embed site
var assets embed.FS

type D map[string]any
type Config struct {
	Dir, IP, Name, Nick, Space, Cert, Key, Domain, Local, Restore, To string
	Port                                                              int
	Pilot, Create                                                     bool
}
type Server struct {
	Config
	db                      *sql.DB
	net                     *net.IPNet
	addr, node, owner, base string
	mu                      sync.Mutex
	peers                   map[*Peer]bool
	pending                 map[string]*Ticket
	attempts                map[string][]int64
	pollTimer               *time.Timer
}
type Ticket struct {
	Recovery, Recipient                          string
	Link, Assisted                               bool
	Failures                                     int
	ID, Name, Nick, Code, Device, Target, Status string
	Exp                                          int64
}
type Fault struct {
	Code   int
	Reason string
}

func need(b bool, code int, msg string) {
	if !b {
		panic(Fault{code, msg})
	}
}
func must(err error) {
	if err != nil {
		panic(err)
	}
}
func id(n int) string {
	b := make([]byte, n)
	_, err := rand.Read(b)
	must(err)
	return hex.EncodeToString(b)
}
func uuid() string {
	s := id(16)
	return s[:8] + "-" + s[8:12] + "-4" + s[13:16] + "-a" + s[17:20] + "-" + s[20:]
}
func hash(v string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(v))) }
func js(v any) string      { b, e := json.Marshal(v); must(e); return string(b) }
func reply(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	must(json.NewEncoder(w).Encode(v))
}
func now() int64 { return time.Now().Unix() }
func text(v any) string {
	if v == nil {
		return ""
	}
	return fmt.Sprint(v)
}
func num(v any) int64                              { n, _ := strconv.ParseInt(text(v), 10, 64); return n }
func (d D) s(k string) string                      { return strings.TrimSpace(text(d[k])) }
func (d D) i(k string) int64                       { return num(d[k]) }
func (d D) b(k string) bool                        { return d[k] == true }
func parse(s string) D                             { var d D; must(json.Unmarshal([]byte(s), &d)); return d }
func run(t *sql.Tx, q string, a ...any) sql.Result { r, e := t.Exec(q, a...); must(e); return r }
func rows(t *sql.Tx, q string, a ...any) []D {
	r, e := t.Query(q, a...)
	must(e)
	defer r.Close()
	cols, e := r.Columns()
	must(e)
	list := []D{}
	for r.Next() {
		vs := make([]any, len(cols))
		for i := range vs {
			vs[i] = new(any)
		}
		must(r.Scan(vs...))
		d := D{}
		for i, k := range cols {
			d[k] = *vs[i].(*any)
		}
		list = append(list, d)
	}
	must(r.Err())
	return list
}
func one(t *sql.Tx, q string, a ...any) D {
	r := rows(t, q, a...)
	if len(r) > 0 {
		return r[0]
	}
	return D{}
}

const schema = `
CREATE TABLE hub(id TEXT PRIMARY KEY,name TEXT,owner TEXT,rev INTEGER);
CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT,nick TEXT UNIQUE,settings TEXT DEFAULT '{}');
CREATE TABLE devices(id TEXT PRIMARY KEY,uid TEXT REFERENCES users,secret TEXT UNIQUE,label TEXT,expires INTEGER,host INTEGER DEFAULT 0);
CREATE TABLE rooms(id TEXT PRIMARY KEY,title TEXT,kind TEXT);
CREATE TABLE members(room TEXT REFERENCES rooms,uid TEXT REFERENCES users,role TEXT,seen INTEGER DEFAULT 0,got INTEGER DEFAULT 0,mute INTEGER DEFAULT 0,archive INTEGER DEFAULT 0,PRIMARY KEY(room,uid));
CREATE TABLE files(id TEXT PRIMARY KEY,room TEXT REFERENCES rooms,uid TEXT REFERENCES users,name TEXT,mime TEXT,size INTEGER);
CREATE TABLE messages(seq INTEGER PRIMARY KEY AUTOINCREMENT,room TEXT REFERENCES rooms,uid TEXT REFERENCES users,cid TEXT,rev INTEGER,body TEXT,UNIQUE(uid,cid));
CREATE INDEX recent ON messages(room,seq);
CREATE INDEX delta ON messages(rev);
PRAGMA user_version=1;`

var nickOK = regexp.MustCompile(`^[\pL0-9_.-]{2,32}$`)

func valid(name, nick string) {
	need(len(name) > 0 && len([]rune(name)) <= 48 && nickOK.MatchString(nick), 400, "Введите имя и ник из 2–32 букв, цифр или ._-")
}
func addUser(t *sql.Tx, name, nick, role string) string {
	valid(name, nick)
	need(one(t, "SELECT id FROM users WHERE nick=?", nick).s("id") == "", 409, "Ник занят")
	u := uuid()
	run(t, "INSERT INTO users(id,name,nick) VALUES(?,?,?)", u, name, nick)
	run(t, "INSERT INTO members(room,uid,role) VALUES('general',?,?)", u, role)
	run(t, "INSERT INTO rooms VALUES(?, 'Избранное', 'saved')", u)
	run(t, "INSERT INTO members(room,uid,role) VALUES(?,?,'admin')", u, u)
	return u
}
func device(t *sql.Tx, u, label string, host bool) string {
	token := id(32)
	run(t, "INSERT INTO devices VALUES(?,?,?,?,?,?)", uuid(), u, hash(token), label, now()+30*86400, host)
	return token
}
func (s *Server) init() string {
	must(os.MkdirAll(filepath.Join(s.Dir, "files"), 0700))
	if s.Create {
		valid(strings.TrimSpace(s.Name), strings.ToLower(strings.TrimSpace(s.Nick)))
		need(strings.TrimSpace(s.Space) != "" && len([]rune(s.Space)) <= 64, 400, "Введите название пространства")
	}
	path := filepath.Join(s.Dir, "space.db")
	_, e := os.Stat(path)
	need((s.Create && os.IsNotExist(e)) || (!s.Create && e == nil), 409, "Проверьте папку пространства. Создание поверх базы и замена пропавшей базы запрещены")
	u := url.URL{Scheme: "file", Path: path, RawQuery: "_journal_mode=WAL&_busy_timeout=5000&_foreign_keys=on&_synchronous=FULL"}
	s.db, e = sql.Open("sqlite3", u.String())
	must(e)
	s.db.SetMaxOpenConns(1)
	t, e := s.db.Begin()
	must(e)
	defer t.Rollback()
	if s.Create {
		need(strings.TrimSpace(s.Space) != "" && len([]rune(s.Space)) <= 64, 400, "Введите название пространства")
		run(t, schema)
		run(t, "INSERT INTO rooms VALUES('general','Общий','group')")
		owner := addUser(t, strings.TrimSpace(s.Name), strings.ToLower(strings.TrimSpace(s.Nick)), "admin")
		run(t, "INSERT INTO hub VALUES(?,?,?,1)", uuid(), s.Space, owner)
	}
	need(one(t, "PRAGMA user_version").i("user_version") == 1, 409, "Несовместимая версия базы")
	run(t, "CREATE TABLE IF NOT EXISTS recovery(uid TEXT PRIMARY KEY REFERENCES users, digest TEXT NOT NULL)")
	run(t, "CREATE INDEX IF NOT EXISTS thread_messages ON messages(room,json_extract(body,'$.thread'),seq) WHERE json_extract(body,'$.thread') IS NOT NULL")
	run(t, "CREATE INDEX IF NOT EXISTS poll_deadlines ON messages(json_extract(body,'$.expiresAt')) WHERE "+timedPoll)
	run(t, "UPDATE members SET role='member' WHERE role='admin' AND room IN (SELECT id FROM rooms WHERE kind='direct')")
	h := one(t, "SELECT * FROM hub")
	s.node = h.s("id")
	s.owner = h.s("owner")
	s.Space = h.s("name")
	run(t, "DELETE FROM devices WHERE host=1 OR expires<=?", now())
	key := device(t, s.owner, "Mac · организатор", true)
	must(t.Commit())
	// Overdue polls may fire as soon as the timer is created.
	s.mu.Lock()
	s.schedulePolls()
	s.mu.Unlock()
	return key
}
func (s *Server) hosts(r *http.Request) bool {
	h := strings.ToLower(r.Host)
	p := ":" + strconv.Itoa(s.Port)
	if !s.Pilot {
		return h == strings.ToLower(s.Domain)+p
	}
	return h == s.addr || (s.Local != "" && strings.HasSuffix(s.Local, ".local") && h == strings.ToLower(s.Local)+p)
}
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	defer func() {
		if v := recover(); v != nil {
			f, ok := v.(Fault)
			if !ok {
				f = Fault{500, "Не удалось записать данные. Проверьте свободное место"}
				log.Printf("request failed (%T)", v)
			}
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(f.Code)
			reply(w, D{"error": f.Reason})
		}
	}()
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Cross-Origin-Resource-Policy", "same-origin")
	h.Set("Content-Security-Policy", "default-src 'self'; connect-src 'self' ws://"+r.Host+" wss://"+r.Host+"; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	need(s.net.Contains(net.ParseIP(ip)) && s.hosts(r), 403, "Адрес не разрешён")
	scheme := "http"
	if !s.Pilot {
		scheme = "https"
	}
	origin := r.Header.Get("Origin")
	need(origin == "" || strings.EqualFold(origin, scheme+"://"+r.Host), 403, "Другой источник")
	p := r.URL.Path
	if p == "/health" {
		reply(w, D{"node": s.node, "space": s.Space, "assisted": true, "version": 1, "pilot": s.Pilot})
		return
	}
	if p != "/ws" && !strings.HasPrefix(p, "/api/") {
		sub, _ := fs.Sub(assets, "site")
		http.FileServer(http.FS(sub)).ServeHTTP(w, r)
		return
	}
	token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	native := token != ""
	if !native {
		if c, e := r.Cookie("xcn_" + s.node); e == nil {
			token = c.Value
		}
	}
	if p == "/ws" {
		need((native && r.Header.Get("X-XCN") == s.node) || origin != "", 403, "Нужен Origin")
		s.socket(w, r, hash(token))
		return
	}
	if strings.HasPrefix(p, "/api/v1/file/") && r.Method == "GET" {
		s.file(w, r, hash(token))
		return
	}
	need(r.Method == "POST" && r.Header.Get("X-XCN") == s.node, 403, "Неверный узел")
	if p == "/api/v1/upload" {
		s.upload(w, r, hash(token))
		return
	}
	need(p == "/api/v1", 404, "Проверьте версию клиента")
	var a D
	need(json.NewDecoder(http.MaxBytesReader(w, r.Body, 256*1024)).Decode(&a) == nil, 400, "Ошибка запроса")
	s.mu.Lock()
	defer s.mu.Unlock()
	t, e := s.db.Begin()
	must(e)
	defer t.Rollback()
	var out D
	var fresh string
	if a.s("op") == "join" || a.s("op") == "claim" {
		out, fresh = s.join(t, a, ip)
	} else {
		d := auth(t, hash(token))
		out = s.command(t, a, d)
	}
	must(t.Commit())
	if a.s("op") == "send" && a["expiresAt"] != nil {
		s.schedulePolls()
	}
	if fresh != "" {
		if r.Header.Get("X-Client") == "mac" && origin == "" {
			out["token"] = fresh
		} else {
			http.SetCookie(w, &http.Cookie{Name: "xcn_" + s.node, Value: fresh, Path: "/", HttpOnly: true, Secure: !s.Pilot, SameSite: http.SameSiteStrictMode, MaxAge: 30 * 86400})
		}
	}
	if a.s("op") == "logout" && !native {
		http.SetCookie(w, &http.Cookie{Name: "xcn_" + s.node, Path: "/", MaxAge: -1, HttpOnly: true, SameSite: http.SameSiteStrictMode, Secure: !s.Pilot})
	}
	if a.s("op") == "revoke" || a.s("op") == "logout" || (a.s("op") == "claim" && fresh != "") {
		s.closeRevoked()
	}
	if a.s("op") != "sync" && a.s("op") != "history" && a.s("op") != "media" && a.s("op") != "thread" && a.s("op") != "search" && (a.s("op") != "claim" || fresh != "") && out["same"] != true {
		s.invalidate()
	}
	reply(w, out)
}
func auth(t *sql.Tx, k string) D {
	d := one(t, "SELECT id,uid,host FROM devices WHERE secret=? AND expires>?", k, now())
	need(d.s("uid") != "", 401, "Сессия истекла или отозвана")
	return d
}
func checkRecovery(t *sql.Tx, u, digest string) {
	need(one(t, "SELECT uid FROM recovery WHERE uid=? AND digest=?", u, digest).s("uid") == u && u != "", 403, "Код восстановления недействителен")
	need(one(t, "SELECT id FROM devices WHERE uid=? AND expires>? LIMIT 1", u, now()).s("id") == "", 409, "Подтвердите привязку на действующем устройстве без кода восстановления")
}

func (s *Server) join(t *sql.Tx, a D, ip string) (D, string) {
	for k, q := range s.pending {
		if q.Exp < now() {
			delete(s.pending, k)
		}
	}
	if a.s("op") == "claim" {
		key := a.s("key")
		q := s.pending[key]
		need(q != nil, 410, "Заявка истекла. Повторите вход")
		if q.Status == "" {
			return D{"waiting": true}, ""
		}
		delete(s.pending, key)
		need(q.Status == "yes", 403, "Заявка отклонена")
		u := q.Recipient
		if q.Assisted {
			// Transfer only on redemption. A denied or abandoned request changes nothing.
			need(u != "" && u != s.owner && q.Link, 403, "Нельзя восстановить этот профиль")
			run(t, "DELETE FROM devices WHERE uid=? AND host=0", u)
			run(t, "DELETE FROM recovery WHERE uid=?", u)
			for k, pending := range s.pending {
				if pending.Recipient == u {
					delete(s.pending, k)
				}
			}
		} else if q.Recovery != "" {
			checkRecovery(t, u, q.Recovery)
			run(t, "DELETE FROM recovery WHERE uid=?", u)
		}
		if !q.Link {
			u = addUser(t, q.Name, q.Nick, "member")
		}
		return D{"ok": true}, device(t, u, q.Device, false)
	}
	times := s.attempts[ip]
	for len(times) > 0 && times[0] < now()-60 {
		times = times[1:]
	}
	need(len(times) < 15 && len(s.pending) < 128, 429, "Слишком много заявок. Подождите минуту")
	s.attempts[ip] = append(times, now())
	nick := strings.ToLower(strings.TrimPrefix(a.s("nick"), "@"))
	assisted := a.b("assisted")
	need(!assisted || (a.b("link") && a.s("recovery") == ""), 400, "Выберите один способ входа")
	name := a.s("name")
	label := "Браузер"
	if a.b("mac") {
		label = "Mac"
	}
	u := one(t, "SELECT * FROM users WHERE nick=?", nick)
	target := s.owner
	recovery := ""
	if a.b("link") {
		need(u.s("id") != "", 404, "Ник не найден")
		target = u.s("id")
		name = u.s("name")
		if assisted {
			need(target != s.owner, 403, "Войдите на Mac организатора и подтвердите обычную привязку")
			target = s.owner
			label = "Возврат доступа · " + label
		} else if a.s("recovery") != "" {
			recovery = hash(strings.ToLower(a.s("recovery")))
			checkRecovery(t, target, recovery)
			target = s.owner
			label = "Восстановление · " + label
		} else {
			need(one(t, "SELECT id FROM devices WHERE uid=? AND expires>? LIMIT 1", target, now()).s("id") != "", 409, "Нет активных устройств. Выберите «Восстановить через организатора» или введите сохранённый код.")
			label = "Привязка · " + label
		}
	} else {
		valid(name, nick)
		need(u.s("id") == "", 409, "Ник занят. Для своего профиля выберите привязку")
	}
	k := id(32)
	code := strings.ToUpper(id(3))
	s.pending[k] = &Ticket{Assisted: assisted, Recipient: u.s("id"), Recovery: recovery, Link: a.b("link"), ID: uuid(), Name: name, Nick: nick, Code: code, Device: label, Target: target, Exp: now() + 180}
	time.AfterFunc(181*time.Second, func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if q := s.pending[k]; q != nil && q.Exp <= now() {
			delete(s.pending, k)
			s.invalidate()
		}
	})
	return D{"key": k, "code": code, "assisted": assisted}, ""
}
func main() {
	defer func() {
		if v := recover(); v != nil {
			msg := "Ошибка запуска. Проверьте файлы, сертификат и доступ к диску"
			if f, ok := v.(Fault); ok {
				msg = f.Reason
			}
			fmt.Println(js(D{"error": msg}))
			os.Exit(1)
		}
	}()
	syscall.Umask(0077)
	in := bufio.NewReader(os.Stdin)
	line, e := in.ReadBytes('\n')
	must(e)
	s := &Server{peers: map[*Peer]bool{}, pending: map[string]*Ticket{}, attempts: map[string][]int64{}}
	must(json.Unmarshal(line, &s.Config))
	if s.Restore != "" {
		snapshot(s.Restore, s.To, true)
		fmt.Println(`{"ok":true}`)
		return
	}
	if s.To != "" {
		snapshot(s.Dir, s.To, false)
		fmt.Println(js(D{"ok": true}))
		return
	}
	ip := net.ParseIP(s.IP)
	need(ip != nil && ip.To4() != nil && ip.IsPrivate(), 400, "Нужен частный IPv4")
	interfaces, e := net.Interfaces()
	must(e)
	for _, f := range interfaces {
		if !strings.HasPrefix(f.Name, "en") || f.Flags&net.FlagUp == 0 {
			continue
		}
		aa, _ := f.Addrs()
		for _, x := range aa {
			if n, ok := x.(*net.IPNet); ok && ip.Equal(n.IP) {
				s.net = n
			}
		}
	}
	need(s.net != nil, 400, "Нет доступа к выбранной локальной сети")
	need(s.Port >= 1024 && s.Port <= 65535, 400, "Выберите порт 1024–65535")
	s.addr = net.JoinHostPort(s.IP, strconv.Itoa(s.Port))
	s.base = "http://" + s.addr
	var cert tls.Certificate
	if !s.Pilot {
		need(s.Domain != "" && !strings.ContainsAny(s.Domain, "/:@ "), 400, "Укажите имя узла для TLS")
		cert, e = tls.LoadX509KeyPair(s.Cert, s.Key)
		must(e)
		must(cert.Leaf.VerifyHostname(s.Domain))
		s.base = "https://" + net.JoinHostPort(s.Domain, strconv.Itoa(s.Port))
	}
	l, e := net.Listen("tcp4", s.addr)
	if errors.Is(e, syscall.EADDRINUSE) {
		for p := 8788; p < 8900; p++ {
			if a, err := net.Listen("tcp4", net.JoinHostPort(s.IP, strconv.Itoa(p))); err == nil {
				a.Close()
				fmt.Println(js(D{"error": "Порт занят", "port": p}))
				return
			}
		}
	}
	must(e)
	lock, e := os.OpenFile(filepath.Join(s.Dir, ".lock"), os.O_CREATE|os.O_WRONLY, 0600)
	must(e)
	defer lock.Close()
	need(syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) == nil, 409, "Пространство уже запущено")
	key := s.init()
	defer s.db.Close()
	defer s.stopPollTimer()
	srv := &http.Server{Handler: s, WriteTimeout: 3 * time.Minute, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 3 * time.Minute, IdleTimeout: 65 * time.Second, ErrorLog: log.New(io.Discard, "", 0)}
	if !s.Pilot {
		l = tls.NewListener(l, &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12})
	}
	ch := make(chan os.Signal, 1)
	signal.Notify(ch, os.Interrupt, syscall.SIGTERM)
	go func() { in.ReadByte(); ch <- os.Interrupt }()
	go func() {
		if err := srv.Serve(l); err != nil && err != http.ErrServerClosed {
			ch <- os.Interrupt
		}
	}()
	fmt.Println(js(D{"url": s.base, "token": key, "node": s.node, "space": s.Space}))
	<-ch
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	srv.Shutdown(ctx)
}
