package main

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"
)

type account struct {
	uid, name, nick string
	keys            []webauthn.Credential
}

func (u account) WebAuthnID() []byte                         { return []byte(u.uid) }
func (u account) WebAuthnName() string                       { return "@" + u.nick }
func (u account) WebAuthnDisplayName() string                { return u.name }
func (u account) WebAuthnCredentials() []webauthn.Credential { return u.keys }
func newPasskeys(domain, origin string) *webauthn.WebAuthn {
	w, err := webauthn.New(&webauthn.Config{
		RPID: domain, RPDisplayName: "ХСН", RPOrigins: []string{origin},
		AuthenticatorSelection: protocol.AuthenticatorSelection{ResidentKey: protocol.ResidentKeyRequirementRequired, UserVerification: protocol.VerificationRequired},
	})
	must(err)
	return w
}
func passkeyUser(t *sql.Tx, uid string) account {
	u := one(t, "SELECT name,nick FROM users WHERE id=?", uid)
	need(u.s("nick") != "", 403, "Профиль недоступен")
	user := account{uid: uid, name: u.s("name"), nick: u.s("nick")}
	for _, r := range rows(t, "SELECT credential FROM passkeys WHERE uid=?", uid) {
		var c webauthn.Credential
		must(json.Unmarshal([]byte(r.s("credential")), &c))
		user.keys = append(user.keys, c)
	}
	return user
}
func credentialID(raw []byte) string { return base64.RawURLEncoding.EncodeToString(raw) }
func guestPasskey(op string) bool    { return op == "keyLogin" || op == "verifyKey" }
func ceremony(t *sql.Tx, kind, device string, opts any, session *webauthn.SessionData) D {
	expireAccess(t)
	need(one(t, "SELECT count(*) AS n FROM ceremonies").i("n") < 256, 429, "Повторите вход через минуту")
	key := id(32)
	run(t, "INSERT INTO ceremonies VALUES(?,?,?,?,?)", hash(key), device, kind, js(session), now()+180)
	return D{"key": key, "options": opts}
}
func takeChallenge(t *sql.Tx, a D, kind, device string) (webauthn.SessionData, *http.Request) {
	q := one(t, "DELETE FROM ceremonies WHERE digest=? AND device=? AND kind=? AND expires>? RETURNING data", hash(a.s("key")), device, kind, now())
	need(q.s("data") != "", 410, "Ключ не подтверждён вовремя. Повторите вход.")
	var session webauthn.SessionData
	must(json.Unmarshal([]byte(q.s("data")), &session))
	req, e := http.NewRequest("POST", "https://localhost/", strings.NewReader(js(a["credential"])))
	must(e)
	return session, req
}
func (s *Server) manageKey(t *sql.Tx, a, d D) D {
	u := d.s("uid")
	if a.s("op") == "deleteKey" {
		res := run(t, "DELETE FROM passkeys WHERE uid=? AND id=?", u, a.s("id"))
		n, e := res.RowsAffected()
		must(e)
		need(n == 1, 404, "Этот ключ уже недоступен")
		return D{"ok": true}
	}
	user := passkeyUser(t, u)
	need(len(user.keys) < 10, 409, "Удалите старый ключ входа")
	if a.s("op") == "registerKey" {
		exclude := []protocol.CredentialDescriptor{}
		for _, key := range user.keys {
			exclude = append(exclude, key.Descriptor())
		}
		opts, session, e := s.hosted.passkeys.BeginRegistration(user, webauthn.WithExclusions(exclude), webauthn.WithResidentKeyRequirement(protocol.ResidentKeyRequirementRequired))
		must(e)
		return ceremony(t, "register", d.s("id"), opts, session)
	}
	session, req := takeChallenge(t, a, "register", d.s("id"))
	key, e := s.hosted.passkeys.FinishRegistration(user, session, req)
	if e != nil {
		return D{"_denied": "Не удалось подтвердить ключ. Повторите добавление."}
	}
	label := one(t, "SELECT label FROM devices WHERE id=?", d.s("id")).s("label")
	res := run(t, "INSERT OR IGNORE INTO passkeys VALUES(?,?,?,?,?,0)", credentialID(key.ID), u, js(key), label, now())
	n, err := res.RowsAffected()
	must(err)
	need(n == 1, 409, "Этот ключ уже добавлен")
	return D{"ok": true}
}
func (s *Server) keyLogin(t *sql.Tx, a D, label string) (D, string, int64) {
	if a.s("op") == "keyLogin" {
		opts, session, e := s.hosted.passkeys.BeginDiscoverableLogin(webauthn.WithUserVerification(protocol.VerificationRequired))
		must(e)
		return ceremony(t, "login", "", opts, session), "", 0
	}
	session, req := takeChallenge(t, a, "login", "")
	lookup := func(raw, handle []byte) (webauthn.User, error) {
		row := one(t, "SELECT uid FROM passkeys WHERE id=?", credentialID(raw))
		if row.s("uid") == "" || row.s("uid") != string(handle) {
			return nil, errors.New("unknown key")
		}
		return passkeyUser(t, row.s("uid")), nil
	}
	user, key, e := s.hosted.passkeys.FinishPasskeyLogin(lookup, session, req)
	if e != nil || key == nil || key.Authenticator.CloneWarning {
		return D{"_denied": "Ключ не подошёл. Попробуйте другой способ входа."}, "", 0
	}
	uid := string(user.WebAuthnID())
	run(t, "UPDATE passkeys SET credential=?,lastUsed=? WHERE id=? AND uid=?", js(key), now(), credentialID(key.ID), uid)
	return D{"ok": true}, device(t, uid, label, false), 0
}
