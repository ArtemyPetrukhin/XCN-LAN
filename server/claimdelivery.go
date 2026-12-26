package main

import (
	"database/sql"
	"encoding/hex"
	"net/http"
	"time"
)

// A claim consumes its invitation exactly once. If the response was lost,
// only that in-memory attempt may finish receiving the same device. No
// token or attempt secret is stored here or persisted to the workspace.
type claimDelivery struct {
	sessionHash string
	until       int64
}

func claimID(a D, r *http.Request) string {
	if a.s("op") != "claim" && a.s("op") != "cancelJoin" {
		return ""
	}
	key, attempt := a.s("key"), a.s("attempt")
	if len(key) != 64 || len(attempt) != 64 {
		return ""
	}
	if _, err := hex.DecodeString(attempt); err != nil {
		return ""
	}
	channel := "web"
	if r.Header.Get("X-Client") == "mac" && r.Header.Get("Origin") == "" {
		channel = "native"
	}
	return hash(channel + ":" + key + ":" + attempt)
}

// Called only under s.mu. Expiry is anchored at issuance, never at a retry.
func (s *Server) claimDelivery(id string) *claimDelivery {
	entry := s.claimDeliveries[id]
	if entry != nil && entry.until <= now() {
		delete(s.claimDeliveries, id)
		return nil
	}
	return entry
}

func (s *Server) rememberClaim(id, token string, deadline int64) {
	if s.claimDeliveries == nil {
		s.claimDeliveries = map[string]*claimDelivery{}
	}
	entry := &claimDelivery{sessionHash: hash(token), until: min(now()+45, deadline)}
	s.claimDeliveries[id] = entry
	time.AfterFunc(46*time.Second, func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.claimDeliveries[id] == entry {
			delete(s.claimDeliveries, id)
		}
	})
}

func (s *Server) confirmClaim(key string) {
	for id, entry := range s.claimDeliveries {
		if entry.sessionHash == key {
			delete(s.claimDeliveries, id)
		}
	}
}

// A browser may have received the HttpOnly cookie but missed the body. If
// the credential itself was lost, rotate it on the existing device. The
// row check also covers logout, revocation and subsequent assisted recovery.
func (entry *claimDelivery) retry(t *sql.Tx, token string) (D, string) {
	device := one(t, "SELECT id FROM devices WHERE secret=? AND expires>?", entry.sessionHash, now())
	need(device.s("id") != "", 410, "Вход недоступен. Повторите подключение")
	if token != "" && hash(token) == entry.sessionHash {
		return D{"ok": true}, ""
	}
	fresh := id(32)
	run(t, "UPDATE devices SET secret=? WHERE id=?", hash(fresh), device.s("id"))
	return D{"ok": true}, fresh
}
