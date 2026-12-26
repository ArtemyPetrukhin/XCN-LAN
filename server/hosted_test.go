package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
)

const hostTest = "messenger.example.com"
const testBase = "https://" + hostTest

func testServer(dir string, create bool, secret string) *Server {
	s := &Server{Config: Config{Dir: dir, Name: "Владелец", Nick: "admin", Space: "Тест", Create: create}, hosted: hostedConfig(hostTest, hash(secret)), peers: map[*Peer]bool{}, pending: map[string]*Ticket{}, attempts: map[string][]int64{}}
	if s.init() != "" {
		panic("issued native key on hosted server")
	}
	return s
}
func stopTest(s *Server) { s.stopPollTimer(); s.stopScheduled(); s.readers.Close(); s.db.Close() }

type session struct {
	t      *testing.T
	s      *Server
	cookie *http.Cookie
	device string
}

func (c *session) post(a D) (int, D) {
	req := httptest.NewRequest("POST", testBase+"/api/v1", bytes.NewBufferString(js(a)))
	req.Header.Set("X-Forwarded-Proto", "https")
	req.Header.Set("Origin", testBase)
	req.Header.Set("X-XCN", c.s.node)
	req.Header.Set("Content-Type", "application/json")
	if c.device != "" {
		req.Header.Set("X-XCN-Device", c.device)
	}
	if c.cookie != nil {
		req.AddCookie(c.cookie)
	}
	rec := httptest.NewRecorder()
	c.s.ServeHTTP(rec, req)
	var d D
	if err := json.Unmarshal(rec.Body.Bytes(), &d); err != nil {
		c.t.Errorf("invalid JSON for %s, HTTP %d", a.s("op"), rec.Code)
	}
	for _, cookie := range rec.Result().Cookies() {
		if cookie.Name != "__Host-xcn_"+c.s.node || cookie.Path != "/" || cookie.Domain != "" || !cookie.HttpOnly || !cookie.Secure || cookie.SameSite != http.SameSiteStrictMode {
			c.t.Error("insecure cookie")
		}
		c.cookie = cookie
	}
	if d.s("token") != "" {
		c.t.Error("leaked session")
	}
	if a.s("op") == "sync" && rec.Code == 200 {
		c.device = d.s("device")
	}
	return rec.Code, d
}
func (c *session) expect(status int, a D) D {
	c.t.Helper()
	code, out := c.post(a)
	if status != code {
		c.t.Fatalf("%s expected %d got %d: %s", a.s("op"), status, code, out.s("error"))
	}
	return out
}
func (c *session) sign(ticket D) D {
	c.t.Helper()
	c.expect(200, D{"op": "claim", "key": ticket.s("key"), "attempt": id(32)})
	return c.expect(200, D{"op": "sync"})
}
func adminSession(t *testing.T, s *Server, key string) *session {
	c := &session{t: t, s: s}
	me := c.sign(c.expect(200, D{"op": "join", "ownerKey": key, "name": "Хозяин", "nick": "owner"}))
	if me.s("me") != s.owner || me.s("owner") != s.owner {
		t.Fatal("wrong owner")
	}
	return c
}
func TestHostedApprovalsSurviveRestart(t *testing.T) {
	dir, root := t.TempDir(), id(32)
	s := testServer(dir, true, root)
	admin := adminSession(t, s, root)
	member := &session{t: t, s: s}
	member.expect(410, D{"op": "join", "ownerKey": root})
	member.expect(403, D{"op": "join", "ownerKey": id(32)})
	q := member.expect(200, D{"op": "join", "name": "Друг", "nick": "drug"})
	if !q.b("durable") || q.i("expiresIn") < 86390 {
		t.Fatal("wrong duration")
	}
	if !member.expect(200, D{"op": "claim", "key": q.s("key")}).b("waiting") {
		t.Fatal("unapproved")
	}
	member.expect(401, D{"op": "sync"})
	node := s.node
	stopTest(s)
	s = testServer(dir, false, root)
	defer stopTest(s)
	admin.s = s
	member.s = s
	if s.node != node {
		t.Fatal("changed node")
	}
	inbox := admin.expect(200, D{"op": "sync"})
	tickets := inbox["tickets"].([]any)
	if len(tickets) != 1 || bytes.Contains([]byte(js(inbox)), []byte(q.s("key"))) {
		t.Fatal("approval queue")
	}
	ticket := tickets[0].(map[string]any)
	admin.expect(200, D{"op": "approve", "id": ticket["id"]})
	profile := member.sign(q)
	if profile.s("me") == s.owner || profile["invites"] != nil {
		t.Fatal("escalation")
	}
	member.expect(403, D{"op": "createInvite"})
	admin.expect(410, D{"op": "approve", "id": ticket["id"]})
	member.expect(401, D{"op": "join", "name": "Other", "nick": "other"})
	reply := member.expect(200, D{"op": "send", "room": "general", "cid": uuid(), "text": "hello"})
	if reply.i("seq") == 0 {
		t.Fatal("missing seq")
	}
	if !bytes.Contains([]byte(js(admin.expect(200, D{"op": "sync"}))), []byte("hello")) {
		t.Fatal("missing message")
	}
}
func TestHostedInvitations(t *testing.T) {
	root := id(32)
	s := testServer(t.TempDir(), true, root)
	defer stopTest(s)
	admin := adminSession(t, s, root)
	newLink := func() D { return admin.expect(200, D{"op": "createInvite", "label": "Для друга"}) }
	a, b := &session{t: t, s: s}, &session{t: t, s: s}
	send := func(c *session, token, nick string) D {
		return c.expect(200, D{"op": "join", "invite": token, "name": "Friend", "nick": nick})
	}
	link := newLink()
	stale := send(a, link.s("invite"), "stale")
	admin.expect(200, D{"op": "revokeInvite", "id": link.s("id")})
	a.expect(410, D{"op": "claim", "key": stale.s("key")})
	a.expect(410, D{"op": "join", "name": "Friend", "nick": "stale", "invite": link.s("invite")})
	link = newLink()
	token := link.s("invite")
	a.expect(400, D{"op": "join", "nick": "owner", "link": true, "invite": token})
	a.expect(409, D{"op": "join", "nick": "owner", "name": "test", "invite": token})
	qa, qb := send(a, token, "alex"), send(b, token, "boris")
	if !qa.b("auto") || !qb.b("auto") {
		t.Fatal("requires approval")
	}
	if bytes.Contains([]byte(js(admin.expect(200, D{"op": "sync"}))), []byte(token)) {
		t.Fatal("replayed full invitation in sync")
	}
	var wg sync.WaitGroup
	codes := make(chan int, 2)
	for c, q := range map[*session]D{a: qa, b: qb} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			code, _ := c.post(D{"op": "claim", "key": q.s("key"), "attempt": id(32)})
			codes <- code
		}()
	}
	wg.Wait()
	close(codes)
	seen := map[int]int{}
	for code := range codes {
		seen[code]++
	}
	if seen[200] != 1 || seen[410] != 1 {
		t.Fatalf("double claim: %v", seen)
	}
	stop := newLink()
	_, e := s.db.Exec("UPDATE invitations SET expires=0 WHERE id=?", stop.s("id"))
	must(e)
	(&session{t: t, s: s}).expect(410, D{"op": "join", "name": "Expired", "nick": "expired", "invite": stop.s("invite")})
}
func TestHostedTransport(t *testing.T) {
	root := id(32)
	s := testServer(t.TempDir(), true, root)
	defer stopTest(s)
	for _, tc := range []struct {
		method, path, host, origin, proto string
		status                            int
	}{
		{"GET", "/health", hostTest, "", "https", 200},
		{"GET", "/readyz", "healthcheck.railway.app", "", "", 200},
		{"GET", "/health", "other.example", "", "https", 403},
		{"GET", "/health", hostTest, "", "http", 403},
		{"POST", "/api/v1", hostTest, "", "https", 403},
		{"POST", "/api/v1", hostTest, "https://other.example", "https", 403},
		{"GET", "/ws", hostTest, "https://other.example", "https", 403},
	} {
		r := httptest.NewRequest(tc.method, testBase+tc.path, nil)
		r.Host = tc.host
		r.Header.Set("Origin", tc.origin)
		r.Header.Set("X-Forwarded-Proto", tc.proto)
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		if w.Code != tc.status {
			t.Errorf("%s %s got %d", tc.path, tc.host, w.Code)
		}
	}
	c := &session{t: t, s: s}
	auth := c.expect(200, D{"op": "keyLogin"})
	c.expect(403, D{"op": "verifyKey", "key": auth.s("key"), "credential": D{}})
	c.expect(410, D{"op": "verifyKey", "key": auth.s("key"), "credential": D{}})
	c.expect(401, D{"op": "registerKey"})
}
func TestRejectLANData(t *testing.T) {
	dir := t.TempDir()
	s := &Server{Config: Config{Dir: dir, Name: "Mac", Nick: "mac", Space: "Private", Create: true}}
	token := s.init()
	stopTest(s)
	if token == "" {
		t.Fatal("LAN no longer functional")
	}
	if _, err := os.Stat(filepath.Join(dir, "space.db")); err != nil {
		t.Fatal(err)
	}
	defer func() {
		v, ok := recover().(Fault)
		if !ok || v.Code != 409 {
			t.Fatalf("LAN database should be refused: %v", v)
		}
	}()
	testServer(dir, false, id(32))
}

func TestFirstGuestCanEnterWithoutOwner(t *testing.T) {
	dir, root, link := t.TempDir(), id(32), id(32)
	t.Setenv("XCN_FIRST_INVITE_SHA256", hash(link))
	s := testServer(dir, true, root)
	c := &session{t: t, s: s}
	invitation := D{"op": "join", "name": "Друг", "nick": "friend", "invite": link}
	me := c.sign(c.expect(200, invitation))
	if me.s("me") == s.owner {
		t.Fatal("first guest cannot be owner")
	}
	stopTest(s)
	s = testServer(dir, false, root)
	defer stopTest(s)
	other := &session{t: t, s: s}
	invitation["nick"] = "another"
	other.expect(410, invitation)
	adminSession(t, s, root)
}
