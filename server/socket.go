package main

import (
	"github.com/gorilla/websocket"
	"net/http"
	"time"
)

type Peer struct {
	uid, key, room string
	ws             *websocket.Conn
	events         chan D
	last           time.Time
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
func (s *Server) invalidate() {
	for p := range s.peers {
		p.push(D{"op": "sync"})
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
	uid := s.active(key)
	need(uid != "", 401, "Сессия недействительна")
	up := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	ws, e := up.Upgrade(w, r, nil)
	if e != nil {
		return
	}
	p := &Peer{uid: uid, key: key, ws: ws, events: make(chan D, 256)}
	s.mu.Lock()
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
		for {
			select {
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
	for b := range s.peers {
		if b.uid == p.uid || b.room == "" {
			continue
		}
		if b.room == old || b.room == r {
			yes := r == b.room && s.allowed(b.uid, r, true) && s.allowed(p.uid, r, true)
			b.push(D{"op": "together", "room": b.room, "value": yes})
			if b.room == r {
				p.push(D{"op": "together", "room": r, "value": yes})
			}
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
