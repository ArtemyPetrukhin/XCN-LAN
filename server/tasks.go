package main

import (
	"strings"
	"unicode/utf8"
)

func validateTaskHeading(a D) {
	heading, ok := a["text"].(string)
	heading = strings.TrimSpace(heading)
	need(ok && heading != "" && utf8.RuneCountInString(heading) <= 120, 400, "Введите заголовок списка до 120 символов")
}

func createTasks(m, a D) {
	validateTaskHeading(a)
	for _, key := range []string{"file", "options", "anonymous", "multiple", "canChange", "expiresAt", "sticker", "design", "rain"} {
		_, conflict := a[key]
		need(!conflict, 400, "Отправьте список дел отдельным сообщением")
	}
	values, ok := a["tasks"].([]any)
	need(ok && len(values) >= 1 && len(values) <= 20, 400, "Добавьте от 1 до 20 дел")
	tasks := make([]D, len(values))
	for i, value := range values {
		title, ok := value.(string)
		title = strings.TrimSpace(title)
		need(ok && title != "" && utf8.RuneCountInString(title) <= 160, 400, "В каждом пункте должно быть от 1 до 160 символов")
		tasks[i] = D{"title": title, "assignee": "", "done": false}
	}
	m["tasks"] = tasks
}

func matchingTaskTitle(m D, query string) string {
	tasks, _ := m["tasks"].([]any)
	for _, value := range tasks {
		item, ok := value.(map[string]any)
		if ok && strings.Contains(strings.ToLower(D(item).s("title")), query) {
			return D(item).s("title")
		}
	}
	return ""
}

// The caller has already taken the SQLite write lock for this revision. Read
// and update exactly one item from the stored list, never a client-side copy.
func changeTask(m, a D, user, author string) {
	tasks, ok := m["tasks"].([]any)
	need(ok, 400, "Это не список дел")
	need(!m.b("frozen"), 409, "Сохранённый список нельзя изменить")
	index, ok := a["index"].(float64)
	need(ok && index >= 0 && index < float64(len(tasks)) && index == float64(int(index)), 400, "Выберите пункт списка")
	item, ok := tasks[int(index)].(map[string]any)
	need(ok, 400, "Пункт не найден")
	assignee, done := D(item).s("assignee"), D(item).b("done")
	canManage := user == author || user == assignee
	action, _ := a["action"].(string)
	switch action {
	case "take":
		need(!done, 409, "Дело уже выполнено")
		need(assignee == "" || assignee == user, 409, "Это дело уже взял другой участник")
		item["assignee"] = user
	case "release":
		need(canManage, 403, "Освободить дело может исполнитель или автор списка")
		need(!done, 409, "Сначала верните дело в работу")
		item["assignee"] = ""
	case "finish", "reopen":
		need(canManage, 403, "Изменить статус может исполнитель или автор списка")
		item["done"] = action == "finish"
	default:
		panic(Fault{400, "Выберите действие с задачей"})
	}
}
