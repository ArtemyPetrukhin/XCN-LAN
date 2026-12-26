package main

import "database/sql"

// nil denotes a space-wide change (for example a new avatar). An empty set
// is a read or an idempotent replay. Membership is taken in the same
// transaction as the write. Signals contain no room, account or sequence.
type audience map[string]bool

func changesFor(t *sql.Tx, a, out D, actor string) audience {
	if out["same"] == true {
		return audience{}
	}
	room := a.s("room")
	switch a.s("op") {
	case "sync", "history", "media", "thread", "locate", "forwardPreview":
		return audience{}
	case "claim":
		// Pending claims leave the authenticated clients' views unchanged.
		// Completion is handled separately after the transaction commits.
		return audience{}
	case "keyLogin":
		return audience{}
	case "createInvite", "revokeInvite", "registerKey", "finishKey", "deleteKey", "approve", "deny", "later", "roomPin", "archive", "alerts", "mute", "manageCollection", "collection", "themeLibrary", "folder", "deviceName", "save", "recovery":
		return audience{actor: true}
	case "prefs":
		if a.s("key") == "avatar" {
			return nil
		}
		return audience{actor: true}
	case "schedule":
		if out.s("state") != "sent" {
			return audience{actor: true}
		}
	case "chat":
		room = out.s("id")
	case "forward":
		room = out.s("room")
	case "send", "ack", "edit", "delete", "vote", "stopPoll", "task", "react", "pin", "member", "leaveGroup", "groupProfile":
	default:
		return nil
	}
	recipients := audience{actor: true}
	if a.s("op") == "member" && a.s("role") == "remove" {
		recipients[a.s("id")] = true
	}
	for _, m := range rows(t, "SELECT uid FROM members WHERE room=?", room) {
		recipients[m.s("uid")] = true
	}
	return recipients
}

func (s *Server) notifyChanges(targets audience) {
	if targets != nil && len(targets) == 0 {
		return
	}
	for p := range s.peers {
		if targets == nil || targets[p.uid] {
			p.changed()
		}
	}
}
