package main

import (
	"database/sql"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

type chatFolder struct {
	ID    string   `json:"id"`
	Title string   `json:"title"`
	Color string   `json:"color"`
	Sort  int      `json:"sort"`
	Hide  bool     `json:"hide"`
	IDs   []string `json:"ids"`
}

var folderID = regexp.MustCompile("^[a-zA-Z0-9_.-]{1,96}$")
var rgbHex = regexp.MustCompile("^#[0-9a-fA-F]{6}$")

func defaultFolders() []chatFolder {
	return []chatFolder{
		{"all", "Все", "#ababba", 0, false, []string{}},
		{"private", "Личные", "#51b4ff", 0, false, []string{}},
		{"work", "Работа", "#b675ff", 0, false, []string{}},
		{"family", "Семья", "#1ed760", 0, false, []string{}},
	}
}

// Settings written by older clients can lack an ID, hide flag or even
// a usable list of room IDs. Read them without rewriting the stored profile.
// Reject invalid fields on new writes instead of persisting broken UI state.
func parseFolder(raw any, strict bool) chatFolder {
	m, ok := raw.(map[string]any)
	need(!strict || ok, 400, "Проверьте папку")
	title, _ := m["title"].(string)
	title = strings.TrimSpace(title)
	need(!strict || (title != "" && len([]rune(title)) <= 64), 400, "Название папки должно содержать от 1 до 64 символов")
	if title == "" {
		title = "Без названия"
	}
	id, _ := m["id"].(string)
	if !folderID.MatchString(id) || id == "new" {
		need(!strict || m["id"] == nil, 400, "Проверьте идентификатор папки")
		id = ""
	}
	color, _ := m["color"].(string)
	if !rgbHex.MatchString(color) {
		need(!strict || m["color"] == nil, 400, "Проверьте цвет папки")
		color = "#ababba"
	}
	sort, ok := m["sort"].(float64)
	if !ok || (sort != 0 && sort != 1 && sort != 2) {
		need(!strict || m["sort"] == nil, 400, "Проверьте сортировку папки")
		sort = 0
	}
	hide, ok := m["hide"].(bool)
	need(!strict || ok || m["hide"] == nil, 400, "Проверьте фильтр папки")
	list, ok := m["ids"].([]any)
	need(!strict || ok || m["ids"] == nil, 400, "Проверьте список чатов")
	ids := make([]string, 0, len(list))
	for _, value := range list {
		room, _ := value.(string)
		if !folderID.MatchString(room) {
			need(!strict, 400, "Проверьте идентификатор чата")
			continue
		}
		ids = append(ids, room)
	}
	slices.Sort(ids)
	return chatFolder{ID: id, Title: title, Color: strings.ToLower(color), Sort: int(sort), Hide: hide, IDs: slices.Compact(ids)}
}

func folders(raw any, strict bool) []chatFolder {
	list, ok := raw.([]any)
	need(!strict || ok && len(list) <= 128, 400, "Можно создать не больше 128 папок")
	if len(list) == 0 {
		return defaultFolders()
	}
	result := make([]chatFolder, 0, len(list))
	used := map[string]bool{}
	for _, v := range list {
		f := parseFolder(v, strict)
		if f.ID != "" && used[f.ID] {
			need(!strict, 400, "Идентификаторы папок должны различаться")
			f.ID = ""
		}
		used[f.ID] = true
		result = append(result, f)
	}
	for i, f := range result {
		if f.ID != "" {
			continue
		}
		id := "all"
		for n := i; used[id]; n++ {
			id = "legacy-" + strconv.Itoa(n)
		}
		result[i].ID = id
		used[id] = true
	}
	if !used["all"] {
		need(!strict || len(result) < 128, 400, "Оставьте место для папки со всеми чатами")
		result = slices.Insert(result, 0, defaultFolders()[0])
	}
	return result
}

func storePreferences(t *sql.Tx, uid string, settings D) {
	encoded := js(settings)
	need(len(encoded) <= 220000, 400, "Слишком много данных профиля")
	run(t, "UPDATE users SET settings=? WHERE id=?", encoded, uid)
}

// Apply only the affected folder, using the latest list in the same SQLite
// transaction. Reordering does not depend on the name or contents of a folder.
func changeFolder(t *sql.Tx, u string, a D) D {
	settings := parse(one(t, "SELECT settings FROM users WHERE id=?", u).s("settings"))
	list := folders(settings["folders"], false)
	index := func(id string) int { return slices.IndexFunc(list, func(f chatFolder) bool { return f.ID == id }) }
	id := a.s("id")
	i := index(id)
	const changed = "Папку изменили на другом устройстве. Проверьте новую версию."
	const removed = "Папку удалили на другом устройстве."
	switch a.s("action") {
	case "move":
		to := index(a.s("target"))
		need(i >= 0 && to >= 0, 409, removed)
		if i != to {
			value := list[i]
			list = slices.Delete(list, i, i+1)
			list = slices.Insert(list, to, value)
		}
	case "save", "remove":
		remove := a.s("action") == "remove"
		var value chatFolder
		if remove {
			need(id != "all" && a["base"] != nil, 400, "Эту папку нельзя удалить")
			if i < 0 {
				return D{"folders": list, "same": true}
			}
		} else {
			value = parseFolder(a["value"], true)
			need(id != "" && id == value.ID, 400, "Проверьте идентификатор папки")
			if i >= 0 && js(list[i]) == js(value) {
				return D{"folders": list, "same": true}
			}
		}
		if a["base"] == nil {
			need(i < 0, 409, changed)
			need(len(list) < 128, 400, "Можно создать не больше 128 папок")
			list = append(list, value)
		} else {
			need(i >= 0, 409, removed)
			base := parseFolder(a["base"], false)
			need(base.ID == id && js(base) == js(list[i]), 409, changed)
			if remove {
				list = slices.Delete(list, i, i+1)
			} else {
				list[i] = value
			}
		}
	default:
		panic(Fault{400, "Выберите действие с папкой"})
	}
	settings["folders"] = list
	storePreferences(t, u, settings)
	return D{"folders": list}
}
