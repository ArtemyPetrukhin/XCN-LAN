package main

import (
	"github.com/gorilla/websocket"
	"net/http"
	"time"
)

type Peer struct {
	uid, key, room, device string
	ws                     *websocket.Conn
	events                 chan D
	pending                chan struct{}
	last                   time.Time
}

func (p *Peer) push(m D) {
	select {
	case p.events <- m:
	default:
		p.ws.Close()
	}
}
func (s *Server) online(u string) bool {
	for p := range s.peers {
		if p.uid == u {
			return true
		}
	}
	return false
}
func (s *Server) invalidate() { s.notifyChanges(nil) }

// A pending sync already covers every committed change. Use a dedicated
// slot so a burst of messages cannot fill the ephemeral events queue.
func (p *Peer) changed() {
	select {
	case p.pending <- struct{}{}:
	default:
	}
}
func (s *Server) active(key string) string {
	var u string
	s.db.QueryRow("SELECT uid FROM devices WHERE secret=? AND expires>?", key, now()).Scan(&u)
	return u
}
func (s *Server) closeRevoked() {
	for p := range s.peers {
		if s.active(p.key) == "" {
			p.ws.Close()
		}
	}
}
func (s *Server) socket(w http.ResponseWriter, r *http.Request, key string) {
	uid, device := s.requestSession(w, r, key)
	up := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	ws, e := up.Upgrade(w, r, nil)
	if e != nil {
		return
	}
	p := &Peer{uid: uid, device: device, key: key, ws: ws, events: make(chan D, 256), pending: make(chan struct{}, 1)}
	s.mu.Lock()
	// A revocation can commit while the WebSocket handshake is in progress.
	// Check again under the same lock used for registering and revoking peers.
	if (s.hosted != nil && len(s.peers) >= 256) || s.active(key) != uid {
		s.mu.Unlock()
		ws.Close()
		return
	}
	s.confirmClaim(key)
	s.peers[p] = true
	s.invalidate()
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.peers, p)
		p.presence(s, "")
		close(p.events)
		s.invalidate()
		s.mu.Unlock()
		ws.Close()
	}()
	ws.SetReadLimit(2048)
	touch := func() error { return ws.SetReadDeadline(time.Now().Add(55 * time.Second)) }
	touch()
	ws.SetPongHandler(func(string) error { return touch() })
	go func() {
		defer ws.Close()
		tick := time.NewTicker(18 * time.Second)
		defer tick.Stop()
		ready := p.pending
		var wake <-chan time.Time
		for {
			select {
			case <-ready:
				// Leading signal is immediate. Under continuous traffic send one
				// more snapshot at most every 32ms, with a guaranteed trailing edge.
				ws.SetWriteDeadline(time.Now().Add(5 * time.Second))
				if ws.WriteJSON(D{"op": "sync"}) != nil {
					return
				}
				ready = nil
				wake = time.After(32 * time.Millisecond)
			case <-wake:
				wake = nil
				ready = p.pending
			case m, ok := <-p.events:
				if !ok {
					return
				}
				ws.SetWriteDeadline(time.Now().Add(5 * time.Second))
				if ws.WriteJSON(m) != nil {
					return
				}
			case <-tick.C:
				if s.active(key) == "" || ws.WriteControl(websocket.PingMessage, nil, time.Now().Add(time.Second*5)) != nil {
					return
				}
			}
		}
	}()
	for {
		var a D
		if ws.ReadJSON(&a) != nil {
			return
		}
		touch()
		if a.s("op") == "ping" {
			p.push(D{"op": "pong"})
			continue
		}
		if time.Since(p.last) < 35*time.Millisecond && a.s("op") != "open" {
			continue
		}
		p.last = time.Now()
		s.mu.Lock()
		s.event(p, a)
		s.mu.Unlock()
	}
}
func (s *Server) allowed(u, r string, together bool) bool {
	var kind string
	var opt int
	err := s.db.QueryRow(`SELECT kind,coalesce(json_extract(settings,'$.together'),0) FROM members m JOIN users u ON m.uid=u.id JOIN rooms r ON r.id=m.room WHERE m.room=? AND m.uid=?`, r, u).Scan(&kind, &opt)
	return err == nil && (!together || (kind == "direct" && opt == 1))
}
func (p *Peer) presence(s *Server, r string) {
	old := p.room
	p.room = r
	if old != r {
		s.refreshPresence(old)
	}
	s.refreshPresence(r)
}

// A person might be reading on multiple devices or in multiple tabs.
// Count users, not sockets, and recompute on leave as well as on join.
func (s *Server) refreshPresence(room string) {
	if room == "" {
		return
	}
	var ready int
	err := s.db.QueryRow(`SELECT sum(coalesce(json_extract(u.settings,'$.together'),0))
 FROM rooms r JOIN members m ON r.id=m.room JOIN users u ON m.uid=u.id
 WHERE r.id=? AND r.kind='direct' GROUP BY r.id`, room).Scan(&ready)
	if err != nil {
		return // No shared pointer in groups or saved messages.
	}
	active := make(map[string]bool)
	for peer := range s.peers {
		if peer.room == room {
			active[peer.uid] = true
		}
	}
	yes := ready == 2 && len(active) == 2
	for peer := range s.peers {
		if peer.room == room {
			peer.push(D{"op": "together", "room": room, "value": yes})
		}
	}
}

func (s *Server) refreshUserPresence(uid string) {
	seen := make(map[string]bool)
	for peer := range s.peers {
		if peer.uid == uid && !seen[peer.room] {
			seen[peer.room] = true
			s.refreshPresence(peer.room)
		}
	}
}
func (s *Server) event(p *Peer, a D) {
	if s.active(p.key) == "" {
		p.ws.Close()
		return
	}
	op, r := a.s("op"), a.s("room")
	if op == "open" {
		if r == "" || s.allowed(p.uid, r, false) {
			p.presence(s, r)
		}
		return
	}
	if (op != "typing" && op != "wave") || r != p.room || !s.allowed(p.uid, r, op == "wave") {
		return
	}
	if op == "typing" {
		// Another device can turn this off before the sender receives sync.
		var typing int
		err := s.db.QueryRow("SELECT coalesce(json_extract(settings,'$.typing'),1) FROM users WHERE id=?", p.uid).Scan(&typing)
		if err != nil || typing != 1 {
			return
		}
	}
	x, _ := a["x"].(float64)
	if x < 0 || x > 1 {
		return
	}
	for b := range s.peers {
		if b.room == r && b.uid != p.uid && s.allowed(b.uid, r, op == "wave") {
			b.push(D{"op": op, "room": r, "uid": p.uid, "x": x})
		}
	}
}
