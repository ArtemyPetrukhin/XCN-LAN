package main

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

// Only the field containing the match is needed in the sidebar. The original
// message, attachment and any poll state are fetched separately via around.
func globalPreviews(items []D, viewer, query string) []D {
	hits := make([]D, 0, len(items))
	for _, m := range items {
		value, field := matchContent(m, query)
		lower := strings.ToLower(value)
		index := strings.Index(lower, query)
		if index < 0 || field == "" {
			continue
		}
		// Lowercasing preserves rune count, but can change UTF-8 byte lengths.
		start := utf8.RuneCountInString(lower[:index])
		end := start + utf8.RuneCountInString(query)
		text := []rune(value)
		left, right := previewStart(text, start), min(len(text), end+70)
		for n := 0; right < len(text) && n < 8 && !unicode.IsSpace(text[right]); n++ {
			right++
		}
		lead, tail := string(text[left:start]), string(text[end:right])
		if left != 0 {
			lead = "…" + lead
		}
		if right < len(text) {
			tail += "…"
		}
		match := string(text[start:end])
		if end-start > 96 {
			match = string(text[start:start+96]) + "…"
		}
		// Multiline whitespace before a hit could fill the entire two-line
		// sidebar label. Preserve a single separator at both match boundaries.
		oneLine := func(value string) string {
			space := false
			return strings.Map(func(r rune) rune {
				if unicode.IsSpace(r) {
					if space {
						return -1
					}
					space = true
					return ' '
				}
				space = false
				return r
			}, value)
		}
		author := m.s("uid")
		if m.s("room") == viewer && m.s("author") != "" {
			author = m.s("author")
		}
		hits = append(hits, D{
			"seq": m.i("seq"), "room": m.s("room"), "thread": m.i("thread"),
			"time": m.s("time"), "uid": author, "field": field,
			"lead": strings.TrimLeft(oneLine(lead), " "), "match": oneLine(match), "tail": strings.TrimRight(oneLine(tail), " "),
		})
	}
	return hits
}

// The sidebar is two lines at its narrowest size. Allow a shorter prefix
// for full-width symbols and emoji so the hit itself is always visible.
func previewStart(text []rune, start int) int {
	left, boundary, width := start, start, 0
	for left > 0 {
		r := text[left-1]
		width++
		if r >= 0x2300 {
			width++
		}
		if width > 18 {
			break
		}
		left--
		if unicode.IsSpace(r) {
			boundary = left + 1
		}
	}
	if left == 0 {
		return 0
	}
	if boundary < start {
		return boundary
	}
	return left
}
