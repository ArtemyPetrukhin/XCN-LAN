package main

import (
	"database/sql"
	"log"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

// A canonical UTC timestamp makes SQLite's chronological deadline index sortable.
const deadlineFormat = "2006-01-02T15:04:05.000Z"
const timedPoll = "json_extract(body,'$.closed')=0 AND json_extract(body,'$.expiresAt') IS NOT NULL"

func validateQuestion(a D) {
	question, ok := a["text"].(string)
	question = strings.TrimSpace(question)
	need(ok && question != "" && utf8.RuneCountInString(question) <= 500, 400, "Введите вопрос до 500 символов")
}

func createPoll(m, a D) {
	validateQuestion(a)
	options, ok := a["options"].([]any)
	need(ok && len(options) >= 2 && len(options) <= 12, 400, "Нужно 2–12 вариантов")
	seen := map[string]bool{}
	for i, v := range options {
		opt, ok := v.(string)
		opt = strings.TrimSpace(opt)
		need(ok && opt != "" && utf8.RuneCountInString(opt) <= 200, 400, "Вариант ответа должен содержать от 1 до 200 символов")
		key := strings.ToLower(opt)
		need(!seen[key], 400, "Варианты ответов должны различаться")
		seen[key], options[i] = true, opt
	}
	for _, key := range []string{"anonymous", "multiple", "canChange"} {
		value, present := a[key]
		flag, ok := value.(bool)
		need(!present || ok, 400, "Проверьте настройки опроса")
		m[key] = flag || (!present && key == "canChange")
	}
	if a["expiresAt"] != nil {
		due, err := time.Parse(time.RFC3339Nano, a.s("expiresAt"))
		due = due.UTC().Truncate(time.Millisecond)
		need(err == nil && due.After(time.Now()) && due.Year() <= 9999, 400, "Укажите дату окончания в будущем")
		m["expiresAt"] = due.Format(deadlineFormat)
	}
	m["closed"], m["options"], m["votes"] = false, options, D{}
}

func pollClosed(m D) bool {
	if m.b("closed") || m.b("frozen") {
		return true
	}
	if m["expiresAt"] == nil {
		return false
	}
	due, err := time.Parse(time.RFC3339Nano, m.s("expiresAt"))
	return err != nil || !time.Now().Before(due)
}

// Legacy clients and older databases have one numeric index per ballot.
func ballot(value any, count int, multiple bool) ([]int, bool) {
	items, ok := value.([]any)
	if !ok {
		items = []any{value}
	}
	if len(items) > count || (!multiple && len(items) > 1) {
		return nil, false
	}
	indices := make([]int, 0, len(items))
	for _, item := range items {
		n, ok := item.(float64)
		if !ok || n < 0 || n >= float64(count) || n != float64(int(n)) || slices.Contains(indices, int(n)) {
			return nil, false
		}
		indices = append(indices, int(n))
	}
	slices.Sort(indices)
	return indices, true
}

func castVote(m, a D, uid string) {
	options, ok := m["options"].([]any)
	need(ok, 400, "Опрос не найден")
	need(!pollClosed(m), 409, "Опрос завершён")
	index, single := a["index"]
	indices, many := a["indices"]
	need(single != many, 400, "Проверьте выбранные варианты")
	if single {
		_, ok = index.(float64)
		indices = index
	} else {
		_, ok = indices.([]any)
	}
	need(ok, 400, "Проверьте выбранные варианты")
	selection, ok := ballot(indices, len(options), m.b("multiple"))
	need(ok, 400, "Проверьте выбранные варианты")
	votes, _ := m["votes"].(map[string]any)
	if votes == nil {
		votes = map[string]any{}
		m["votes"] = votes
	}
	if previous, voted := votes[uid]; voted && m["canChange"] == false {
		old, _ := ballot(previous, len(options), m.b("multiple"))
		need(slices.Equal(old, selection), 409, "В этом опросе нельзя изменить голос")
	}
	if len(votes) > 0 || len(selection) > 0 {
		m["started"] = true
	}
	if len(selection) == 0 {
		delete(votes, uid)
	} else {
		votes[uid] = selection
	}
}

// This is the only projection for sync, history, search and saved copies.
// The raw ballot map must never cross the API boundary, even on older records.
func projectPoll(m D, viewer string) {
	votes, _ := m["votes"].(map[string]any)
	delete(m, "votes")
	options, ok := m["options"].([]any)
	if !ok {
		return
	}
	m["anonymous"] = m["anonymous"] != false
	m["canChange"] = m["canChange"] != false
	m["multiple"] = m.b("multiple")
	m["closed"] = pollClosed(m)
	m["started"] = m.b("started") || len(votes) > 0
	if m.b("anonymous") {
		delete(m, "voters")
	}
	if m.b("frozen") {
		return
	}

	counts := make([]int, len(options))
	var voters [][]string
	if !m.b("anonymous") {
		voters = make([][]string, len(options))
		for i := range voters {
			voters[i] = []string{}
		}
	}
	total := 0
	m["myVotes"] = []int{}
	for uid, value := range votes {
		indices, valid := ballot(value, len(options), m.b("multiple"))
		if !valid || len(indices) == 0 {
			continue
		}
		total++
		if uid == viewer {
			m["myVotes"] = indices
		}
		for _, i := range indices {
			counts[i]++
			if voters != nil {
				voters[i] = append(voters[i], uid)
			}
		}
	}
	m["counts"], m["totalVoters"] = counts, total
	if voters != nil {
		for _, list := range voters {
			slices.Sort(list)
		}
		m["voters"] = voters
	}
}

func savePoll(m, source D, viewer string) {
	projectPoll(source, viewer)
	for _, key := range []string{"options", "anonymous", "multiple", "canChange", "expiresAt", "started", "counts", "totalVoters", "myVotes", "voters"} {
		if value, ok := source[key]; ok {
			m[key] = value
		}
	}
	m["frozen"], m["closed"] = true, true
}

// Keep only one timer for the whole space. Server.mu serializes its callback
// with votes. Re-arm from persisted deadlines when the server starts.
func (s *Server) schedulePolls() {
	if s.pollTimer != nil {
		s.pollTimer.Stop()
	}
	var first string
	err := s.db.QueryRow("SELECT json_extract(body,'$.expiresAt') FROM messages WHERE " + timedPoll + " ORDER BY json_extract(body,'$.expiresAt') LIMIT 1").Scan(&first)
	if err == sql.ErrNoRows {
		s.pollTimer = nil
		return
	}
	due, parseErr := time.Parse(deadlineFormat, first)
	if err != nil || parseErr != nil {
		log.Print("Не удалось прочитать срок опроса")
		due = time.Now().Add(time.Minute)
	}
	s.pollTimer = time.AfterFunc(time.Until(due), s.expirePolls)
}

func (s *Server) stopPollTimer() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.pollTimer != nil {
		s.pollTimer.Stop()
		s.pollTimer = nil
	}
}

func (s *Server) expirePolls() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.pollTimer == nil {
		return // Shutdown may have stopped a timer that was already firing.
	}
	targets, err := s.closeDuePolls()
	if err != nil {
		log.Print("Не удалось завершить опросы: ", err)
		s.pollTimer = time.AfterFunc(time.Minute, s.expirePolls)
		return
	}
	s.notifyChanges(targets)
	s.schedulePolls()
}

// Advance the same revision used by ordinary messages, so clients receive
// the final state through incremental sync even if no one votes again.
func (s *Server) closeDuePolls() (audience, error) {
	t, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer t.Rollback()
	due := time.Now().UTC().Format(deadlineFormat)
	const where = timedPoll + " AND json_extract(body,'$.expiresAt')<=?"
	// Resolve every affected room using the same deadline and snapshot as
	// the mutation. Two different polls may expire on the same clock tick.
	members, err := t.Query("SELECT DISTINCT uid FROM members WHERE room IN (SELECT room FROM messages WHERE "+where+")", due)
	if err != nil {
		return nil, err
	}
	defer members.Close()
	targets := audience{}
	for members.Next() {
		var uid string
		if err = members.Scan(&uid); err != nil {
			return nil, err
		}
		targets[uid] = true
	}
	if err = members.Err(); err != nil {
		return nil, err
	}
	result, err := t.Exec("UPDATE messages SET body=json_set(body,'$.closed',json('true')), rev=(SELECT rev+1 FROM hub) WHERE "+where, due)
	if err != nil {
		return nil, err
	}
	changed, err := result.RowsAffected()
	if err != nil || changed == 0 {
		return audience{}, err
	}
	if _, err = t.Exec("UPDATE hub SET rev=rev+1"); err != nil {
		return nil, err
	}
	return targets, t.Commit()
}
