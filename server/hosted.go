package main

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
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

	"github.com/go-webauthn/webauthn/webauthn"
)

// Only the explicit "serve" command constructs this state. A Mac helper
// cannot switch off its private-network check via stdin or the environment.
type hostedSpace struct {
	host, ownerDigest string
	passkeys          *webauthn.WebAuthn
	mu                sync.Mutex
	buckets           map[string]bucket
	reserved          int64
}
type bucket struct {
	since int64
	count int
}

func secretFormat(v string) bool {
	if len(v) != 64 {
		return false
	}
	_, err := hex.DecodeString(v)
	return err == nil
}
func sameDigest(a, b string) bool {
	return len(a) == 64 && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

var dnsName = regexp.MustCompile("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")

func hostedConfig(host, owner string) *hostedSpace {
	host = strings.ToLower(strings.TrimSpace(host))
	u, err := url.Parse("https://" + host)
	need(err == nil && host != "" && len(host) < 260 && u.Host == host && u.Hostname() != "" && u.User == nil && !strings.HasSuffix(host, ":"), 400, "Задайте публичный домен Railway или XCN_HOST без протокола")
	for _, part := range strings.Split(u.Hostname(), ".") {
		need(dnsName.MatchString(part), 400, "Проверьте публичный домен")
	}
	if p := u.Port(); p != "" {
		n, e := strconv.Atoi(p)
		need(e == nil && n > 0 && n <= 65535, 400, "Проверьте порт")
	}
	need(secretFormat(owner), 400, "Задайте XCN_OWNER_SHA256. Используйте scripts/owner-key.sh")
	return &hostedSpace{host: host, ownerDigest: strings.ToLower(owner), passkeys: newPasskeys(u.Hostname(), u.Scheme+"://"+host), buckets: map[string]bucket{}}
}
func envOr(k, def string) string {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return v
	}
	return def
}
func serveHosted() {
	vol := os.Getenv("RAILWAY_VOLUME_MOUNT_PATH")
	if os.Getenv("RAILWAY_PROJECT_ID") != "" || os.Getenv("RAILWAY_ENVIRONMENT_ID") != "" {
		need(vol == "/data", 400, "Подключите постоянный диск Railway к /data")
	}
	dir := envOr("XCN_DATA", "")
	if vol != "" {
		dir = filepath.Join(vol, "xcn-hosted")
	}
	need(filepath.IsAbs(dir) && filepath.Clean(dir) != "/", 400, "Укажите отдельный каталог XCN_DATA")
	host := hostedConfig(envOr("XCN_HOST", os.Getenv("RAILWAY_PUBLIC_DOMAIN")), envOr("XCN_OWNER_SHA256", ""))
	port, err := strconv.Atoi(envOr("PORT", "8080"))
	need(err == nil && port > 0 && port <= 65535, 400, "Проверьте PORT")
	addr := envOr("XCN_LISTEN", "127.0.0.1")
	need(net.ParseIP(addr) != nil, 400, "Проверьте XCN_LISTEN")
	must(os.MkdirAll(dir, 0700))
	lock, err := os.OpenFile(filepath.Join(dir, ".lock"), os.O_CREATE|os.O_WRONLY, 0600)
	must(err)
	defer lock.Close()
	need(syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) == nil, 409, "Пространство уже запущено")
	_, err = os.Stat(filepath.Join(dir, "space.db"))
	need(err == nil || os.IsNotExist(err), 403, "Проверьте доступ к постоянному диску")
	create := os.IsNotExist(err)
	s := &Server{Config: Config{Dir: dir, Create: create, Name: "Владелец", Nick: "admin", Space: envOr("XCN_SPACE", "ХСН · Для своих"), Port: port, Domain: host.host}, base: "https://" + host.host, hosted: host, peers: map[*Peer]bool{}, pending: map[string]*Ticket{}, attempts: map[string][]int64{}}
	s.init()
	defer s.db.Close()
	defer s.readers.Close()
	defer s.stopPollTimer()
	defer s.stopScheduled()
	l, e := net.Listen("tcp", net.JoinHostPort(addr, strconv.Itoa(port)))
	must(e)
	srv := &http.Server{Handler: s, ReadHeaderTimeout: 6 * time.Second, ReadTimeout: 3 * time.Minute, WriteTimeout: 3 * time.Minute, IdleTimeout: 65 * time.Second, MaxHeaderBytes: 32 << 10, ErrorLog: log.New(io.Discard, "", 0)}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	done := make(chan error, 1)
	go func() { done <- srv.Serve(l) }()
	fmt.Println("ХСН · HTTPS proxy ready")
	select {
	case err := <-done:
		if !errors.Is(err, http.ErrServerClosed) {
			must(err)
		}
	case <-ctx.Done():
		drain, cancel := context.WithTimeout(context.Background(), 7*time.Second)
		defer cancel()
		s.mu.Lock()
		for p := range s.peers {
			p.ws.Close()
		}
		s.mu.Unlock()
		_ = srv.Shutdown(drain)
	}
}
func (s *Server) cookieName() string {
	if s.hosted != nil {
		return "__Host-xcn_" + s.node
	}
	return "xcn_" + s.node
}
func (h *hostedSpace) throttle(key string, maxCount int) {
	h.mu.Lock()
	defer h.mu.Unlock()
	stamp := now()
	if len(h.buckets) >= 4096 {
		for k, b := range h.buckets {
			if b.since <= stamp-60 {
				delete(h.buckets, k)
			}
		}
	}
	b, ok := h.buckets[key]
	need(ok || len(h.buckets) < 4096, 429, "Сервер занят. Повторите через минуту")
	if b.since <= stamp-60 {
		b = bucket{since: stamp}
	}
	need(b.count < maxCount, 429, "Слишком много попыток. Подождите минуту")
	b.count++
	h.buckets[key] = b
}
func (h *hostedSpace) proxyRequest(w http.ResponseWriter, r *http.Request) string {
	need(strings.EqualFold(r.Host, h.host) && r.Header.Get("X-Forwarded-Proto") == "https", 403, "Нужен защищённый адрес чата")
	need(r.Header.Get("Authorization") == "" && r.Header.Get("X-Client") != "mac", 403, "Войдите через браузер")
	need(r.Method == "GET" || r.Method == "POST" || r.Method == "HEAD", 405, "Метод не поддерживается")
	if r.Method == "POST" || r.URL.Path == "/ws" {
		need(strings.EqualFold(r.Header.Get("Origin"), "https://"+h.host), 403, "Другой источник")
	}
	if r.URL.Path == "/api/v1" && r.Method == "POST" {
		typ, _, _ := strings.Cut(r.Header.Get("Content-Type"), ";")
		need(strings.EqualFold(strings.TrimSpace(typ), "application/json"), 415, "Нужен JSON")
	}
	hdr := w.Header()
	hdr.Set("Strict-Transport-Security", "max-age=31536000")
	hdr.Set("Permissions-Policy", "camera=(), geolocation=(), microphone=(self)")
	hdr.Set("X-Frame-Options", "DENY")
	hdr.Set("X-Robots-Tag", "noindex, nofollow")
	ip := net.ParseIP(r.Header.Get("X-Real-IP"))
	if ip == nil {
		peer, _, _ := net.SplitHostPort(r.RemoteAddr)
		ip = net.ParseIP(peer)
	}
	// Treat one IPv6 /64 as a single client. Never retain an address on disk.
	if ip != nil && ip.To4() == nil {
		ip = ip.Mask(net.CIDRMask(64, 128))
	}
	key := ip.String()
	if r.Method == "POST" || r.URL.Path == "/ws" {
		h.throttle("api:"+key, 1600)
	}
	return key
}

// Reserve space for all concurrent uploads and leave room for the WAL,
// text messages, and orderly cleanup even on the 0.5 GB plan.
func (s *Server) reserveFile(n int64) func() {
	if s.hosted == nil {
		return func() {}
	}
	if n <= 0 {
		n = limit
	}
	h := s.hosted
	h.mu.Lock()
	defer h.mu.Unlock()
	var st syscall.Statfs_t
	must(syscall.Statfs(s.Dir, &st))
	free := int64(st.Bavail) * int64(st.Bsize)
	need(free-h.reserved >= n+(48<<20), 507, "Мало места для файла. Текстовые сообщения по-прежнему доступны")
	h.reserved += n
	return func() { h.mu.Lock(); h.reserved -= n; h.mu.Unlock() }
}

func initHosting(t *sql.Tx, create bool) {
	// Refuse accidental publication of a copied LAN database.
	if !create {
		need(one(t, "SELECT name FROM sqlite_master WHERE type='table' AND name='host_state'").s("name") != "", 409, "Используйте отдельное интернет-пространство")
	}
	run(t, `CREATE TABLE IF NOT EXISTS host_state(key TEXT PRIMARY KEY,value TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS access_requests(
 id TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, target TEXT NOT NULL, recipient TEXT NOT NULL,
 kind TEXT NOT NULL, name TEXT NOT NULL, nick TEXT NOT NULL, code TEXT NOT NULL,
 device TEXT NOT NULL, proof TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL,
 status TEXT NOT NULL, failures INTEGER NOT NULL DEFAULT 0);
 CREATE INDEX IF NOT EXISTS pending_access ON access_requests(target,status,expires);
 CREATE TABLE IF NOT EXISTS invitations(id TEXT PRIMARY KEY,digest TEXT UNIQUE NOT NULL,label TEXT NOT NULL,expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS passkeys(id TEXT PRIMARY KEY,uid TEXT NOT NULL REFERENCES users,credential TEXT NOT NULL, label TEXT NOT NULL,created INTEGER NOT NULL,lastUsed INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS ceremonies(digest TEXT PRIMARY KEY,device TEXT NOT NULL,kind TEXT NOT NULL,data TEXT NOT NULL,expires INTEGER NOT NULL);`)
	// An optional first invitation only exists on a brand-new disk. Never
	// resurrect an expired, withdrawn or consumed one during a redeploy.
	if first := envOr("XCN_FIRST_INVITE_SHA256", ""); create && first != "" {
		need(secretFormat(first) && !sameDigest(first, envOr("XCN_OWNER_SHA256", "")), 400, "Проверьте первый пригласительный ключ")
		run(t, "INSERT INTO invitations VALUES(?,?,?,?)", uuid(), first, "Первый гость", now()+86400)
	}
	expireAccess(t)
}
func expireAccess(t *sql.Tx) {
	run(t, "DELETE FROM access_requests WHERE expires<=?", now())
	run(t, "DELETE FROM invitations WHERE expires<=?", now())
	run(t, "DELETE FROM ceremonies WHERE expires<=?", now())
}
