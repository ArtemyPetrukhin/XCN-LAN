package main

import (
	"database/sql"
	"strings"
	"time"
)

// Secrets from browser fragments and claim keys never appear in HTTP paths,
// server output, sync payloads or the persistent database.
func (s *Server) hostedEntry(t *sql.Tx, a D, ip, label string) (D, string, int64) {
	h := s.hosted
	if a.s("op") == "claim" {
		return s.redeem(t, a.s("key"))
	}
	h.throttle("entry:"+ip, 24)
	if guestPasskey(a.s("op")) {
		return s.keyLogin(t, a, label)
	}
	expireAccess(t)
	kind, status := "request", "pending"
	name, nick := a.s("name"), strings.ToLower(strings.TrimPrefix(a.s("nick"), "@"))
	target, recipient, proof := s.owner, "", ""
	exp := now() + 180
	assisted, link := a.b("assisted"), a.b("link")
	pass, owner, recovery := a.s("invite"), a.s("ownerKey"), strings.ToLower(a.s("recovery"))
	need(!assisted || (link && recovery == ""), 400, "Выберите один способ входа")
	need(recovery == "" || link, 400, "Выберите вход в свой профиль")
	need(!link || (pass == "" && owner == ""), 400, "Приглашение действует только для нового участника")
	need(pass == "" || owner == "", 400, "Откройте одну ссылку")
	// One queue cannot exhaust all the slots needed for recovery and owner sign-in.
	if owner != "" {
		proof = hash(owner)
		need(secretFormat(owner) && sameDigest(h.ownerDigest, proof), 403, "Неверный ключ владельца")
		need(!ownerUsed(t, proof), 410, "Ссылка владельца уже использована. Выберите вход в свой профиль.")
		recipient = s.owner
		if ownerReady(t) {
			u := one(t, "SELECT name,nick FROM users WHERE id=?", s.owner)
			name, nick = u.s("name"), u.s("nick")
		} else {
			valid(name, nick)
			need(one(t, "SELECT id FROM users WHERE nick=? AND id<>?", nick, s.owner).s("id") == "", 409, "Этот ник уже занят")
		}
		kind, status = "owner", "yes"
	} else if link {
		// A public lookup must not disclose a member's display name or devices.
		need(nickOK.MatchString(nick), 400, "Введите свой ник")
		u := one(t, "SELECT id,name FROM users WHERE nick=?", nick)
		recipient = u.s("id")
		need(recipient != "", 404, "Проверьте ник или создайте новый профиль")
		name = u.s("name")
		target = recipient
		kind = "link"
		switch {
		case assisted:
			need(recipient != s.owner, 403, "Используйте ключ входа или другое устройство владельца")
			target, kind = s.owner, "assisted"
			label = "Возврат доступа · " + label
		case recovery != "":
			need(recipient != s.owner, 403, "Используйте ключ входа владельца")
			proof = hash(recovery)
			checkRecovery(t, recipient, proof)
			kind, status = "recover", "yes"
		default:
			need(one(t, "SELECT id FROM devices WHERE uid=? AND expires>? LIMIT 1", recipient, now()).s("id") != "", 409, "Выберите ключ входа, код восстановления или помощь владельца.")
			label = "Привязка · " + label
		}
	} else {
		valid(name, nick)
		if pass != "" {
			proof = hash(pass)
			need(secretFormat(pass) && one(t, "SELECT id FROM invitations WHERE digest=? AND expires>?", proof, now()).s("id") != "", 410, expiredInvite)
			kind, status = "invite", "yes"
		} else {
			// Only a new member's approval can remain pending overnight.
			exp = now() + 86400
			h.throttle("request:"+ip, 8)
		}
		need(one(t, "SELECT id FROM users WHERE nick=?", nick).s("id") == "", 409, "Ник занят. Для входа в свой профиль выберите «Уже есть профиль».")
	}
	need(one(t, "SELECT count(*) AS n FROM access_requests WHERE kind=?", kind).i("n") < 128, 429, "Очередь заполнена. Повторите позже")
	k, code := id(32), strings.ToUpper(id(3))
	run(t, `INSERT INTO access_requests(id,digest,target,recipient,kind,name,nick,code,device,proof,created,expires,status)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, uuid(), hash(k), target, recipient, kind, name, nick, code, label, proof, time.Now().UnixMilli(), exp, status)
	result := D{"key": k, "code": code, "assisted": assisted, "expiresIn": exp - now(), "canCancel": true, "auto": status == "yes", "durable": kind == "request"}
	if status == "pending" {
		result["_notify"] = target
	}
	return result, "", 0
}

const expiredInvite = "Ссылка уже использована, отозвана или устарела. Запросите новую либо отправьте заявку."

func ownerReady(t *sql.Tx) bool {
	return one(t, "SELECT key FROM host_state WHERE key='claimed'").s("key") != ""
}
func ownerUsed(t *sql.Tx, digest string) bool {
	return one(t, "SELECT key FROM host_state WHERE key=?", "spent:"+digest).s("key") != ""
}
func (s *Server) redeem(t *sql.Tx, key string) (D, string, int64) {
	need(secretFormat(key), 410, "Повторите вход")
	q := one(t, "SELECT * FROM access_requests WHERE digest=? AND expires>?", hash(key), now())
	need(q.s("id") != "", 410, "Заявка истекла. Повторите вход")
	if q.s("status") == "pending" {
		return D{"waiting": true, "expiresIn": q.i("expires") - now()}, "", 0
	}
	run(t, "DELETE FROM access_requests WHERE id=?", q.s("id"))
	if q.s("status") != "yes" {
		return D{"_denied": "Заявка отклонена"}, "", 0
	}
	u, proof := q.s("recipient"), q.s("proof")
	switch q.s("kind") {
	case "owner":
		need(sameDigest(s.hosted.ownerDigest, proof) && !ownerUsed(t, proof), 410, "Ссылка владельца уже недоступна")
		need(u == s.owner, 403, "Проверьте профиль")
		if !ownerReady(t) {
			need(one(t, "SELECT id FROM users WHERE nick=? AND id<>?", q.s("nick"), u).s("id") == "", 409, "Ник занят")
			run(t, "UPDATE users SET name=?,nick=? WHERE id=?", q.s("name"), q.s("nick"), u)
			run(t, "INSERT INTO host_state VALUES('claimed','yes')")
		} else {
			// A newly configured operator key is an explicit emergency reset.
			resetAccess(t, u)
		}
		run(t, "INSERT INTO host_state VALUES(?,'yes')", "spent:"+proof)
		run(t, "DELETE FROM access_requests WHERE kind='owner'")
	case "invite", "request":
		if q.s("kind") == "invite" {
			n, e := run(t, "DELETE FROM invitations WHERE digest=? AND expires>?", proof, now()).RowsAffected()
			must(e)
			need(n == 1, 410, expiredInvite)
			run(t, "DELETE FROM access_requests WHERE kind='invite' AND proof=?", proof)
		}
		u = addUser(t, q.s("name"), q.s("nick"), "member")
	case "assisted":
		need(u != "" && u != s.owner, 403, "Проверьте профиль")
		resetAccess(t, u)
	case "recover":
		checkRecovery(t, u, proof)
		resetAccess(t, u)
	case "link":
		need(u != "" && q.s("target") == u, 403, "Проверьте профиль")
	default:
		panic(Fault{410, "Повторите вход"})
	}
	return D{"ok": true}, device(t, u, q.s("device"), false), q.i("expires")
}
func resetAccess(t *sql.Tx, u string) {
	run(t, "DELETE FROM devices WHERE uid=?", u)
	run(t, "DELETE FROM recovery WHERE uid=?", u)
	run(t, "DELETE FROM passkeys WHERE uid=?", u)
	run(t, "DELETE FROM access_requests WHERE recipient=? OR (target=? AND kind='link')", u, u)
}
func (s *Server) cancelHosted(key string) D {
	var target string
	e := s.db.QueryRow("DELETE FROM access_requests WHERE digest=? RETURNING target", hash(key)).Scan(&target)
	if e != sql.ErrNoRows {
		must(e)
		s.notifyChanges(audience{target: true})
	}
	return D{"ok": true}
}
func (s *Server) hostedTickets(t *sql.Tx, u string) []D {
	qs := rows(t, `SELECT id,kind,nick,name,device,code,expires FROM access_requests
 WHERE target=? AND status='pending' AND expires>? ORDER BY created,id`, u, now())
	for _, q := range qs {
		switch q.s("kind") {
		case "assisted":
			q["assisted"] = true
			delete(q, "code")
		case "link":
			q["link"] = true
		}
		delete(q, "kind")
	}
	return qs
}
func (s *Server) accessPanel(t *sql.Tx, u string, out D) {
	if u == s.owner {
		out["invites"] = rows(t, "SELECT id,label,expires FROM invitations WHERE expires>? ORDER BY expires DESC", now())
	}
	out["passkeys"] = rows(t, "SELECT id,label,created,lastUsed FROM passkeys WHERE uid=? ORDER BY created DESC", u)
}
func (s *Server) hostedCommand(t *sql.Tx, a, d D) D {
	u, op := d.s("uid"), a.s("op")
	switch op {
	case "approve", "deny":
		q := one(t, "SELECT * FROM access_requests WHERE target=? AND id=? AND status='pending' AND expires>?", u, a.s("id"), now())
		need(q.s("id") != "", 410, "Заявка истекла или уже рассмотрена")
		if q.s("kind") == "assisted" {
			need(u == s.owner, 403, "Только владелец может вернуть доступ")
			if op == "approve" && !strings.EqualFold(q.s("code"), a.s("code")) {
				run(t, "UPDATE access_requests SET failures=failures+1,status=CASE WHEN failures>=2 THEN 'no' ELSE status END WHERE id=?", q.s("id"))
				return D{"_denied": "Код не совпал. После трёх попыток заявка отклоняется."}
			}
		}
		state := "no"
		if op == "approve" {
			state = "yes"
		}
		run(t, "UPDATE access_requests SET status=? WHERE id=?", state, q.s("id"))
		return D{"ok": true}
	case "createInvite":
		need(u == s.owner, 403, "Только владелец может выпускать приглашения")
		expireAccess(t)
		need(one(t, "SELECT count(*) AS n FROM invitations").i("n") < 32, 409, "Отзовите старые приглашения")
		label := a.s("label")
		need(len([]rune(label)) <= 40, 400, "Сократите подпись до 40 знаков")
		if label == "" {
			label = "Для друга"
		}
		raw, ref, exp := id(32), uuid(), now()+86400
		run(t, "INSERT INTO invitations VALUES(?,?,?,?)", ref, hash(raw), label, exp)
		return D{"invite": raw, "id": ref, "expires": exp}
	case "revokeInvite":
		need(u == s.owner, 403, "Только владелец может отзывать приглашения")
		run(t, "DELETE FROM invitations WHERE id=?", a.s("id"))
		return D{"ok": true}
	case "registerKey", "finishKey", "deleteKey":
		return s.manageKey(t, a, d)
	}
	return nil
}
