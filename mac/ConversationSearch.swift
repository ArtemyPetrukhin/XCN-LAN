import SwiftUI

// The search page is deliberately separate from Model.messages. A sparse
// result must never advance the room's contiguous history or read cursor.
@MainActor final class ConversationSearch: ObservableObject {
  struct Scope: Equatable {
    let room: String, thread: Int, term: String, author: String, filter: String, collection: String
    let advanced: Bool
    let bounds: [Int]
    var includesPendingNotes: Bool { bounds.isEmpty && term.isEmpty && filter.isEmpty && author.isEmpty }
    var active: Bool {
      !bounds.isEmpty || !term.isEmpty || (advanced && (!author.isEmpty || !filter.isEmpty || !collection.isEmpty))
    }
    func params(before: Int) -> Obj {
      var p: Obj = ["room": room, "query": term, "before": before]
      if advanced {
        if !bounds.isEmpty { p["dateRange"] = bounds }
        if thread > 0 { p["thread"] = thread }
        if !author.isEmpty { p["author"] = author }
        if !filter.isEmpty { p["filter"] = filter }
        if !collection.isEmpty { p["collection"] = collection }
      }
      return p
    }
  }

  @Published var savedFilter = 0
  @Published var day = 0
  @Published var query = ""
  @Published var author = ""
  @Published var kind = ""
  @Published var focus = 0
  @Published private(set) var items: [Obj] = []
  @Published private(set) var more = false
  @Published private(set) var failure = ""
  @Published private(set) var loading = false
  @Published private(set) var selected = 0
  private(set) var request: Scope?
  private var cursors: [Int] = []
  private var job: Task<Void, Never>?
  private var dirty = false
  private var next = 0
  var page: Int { cursors.count + 1 }
  var newer: Bool { !cursors.isEmpty }
  var index: Int { items.firstIndex(where: { $0.seq == selected }) ?? 0 }
  var canStepOlder: Bool { index + 1 < items.count || more }
  var canStepNewer: Bool { index > 0 || newer }

  struct Bookmark {
    let query: String, author: String, kind: String
    let cursors: [Int]
    let selected: Int
    let day: Int
  }
  func bookmark(_ seq: Int) -> Bookmark? {
    let onPage = items.contains(where: { $0.seq == seq })
    // The first hit of a busy day may fall outside the first page.
    guard request?.thread == 0, onPage || day > 0 else { return nil }
    return Bookmark(query: query, author: author, kind: kind, cursors: onPage ? cursors : [],
      selected: seq, day: day)
  }
  func restore(_ bookmark: Bookmark, in m: Model) {
    cancel()
    day = bookmark.day
    query = bookmark.query
    author = bookmark.author
    kind = bookmark.kind
    cursors = bookmark.cursors
    selected = bookmark.selected
    request = scope(m, savedFilter: 0)
    loading = true
    load(m, refresh: true)
  }

  func scope(_ m: Model, savedFilter: Int) -> Scope {
    let enabled = m.saved || m.searchThread
    return Scope(
      room: m.room, thread: m.discussion.seq,
      term: enabled ? query.trimmingCharacters(in: .whitespacesAndNewlines) : "",
      author: enabled && !m.saved ? author : "",
      filter: m.saved ? ["", "media", "files", "links", "pinned"][savedFilter] : (enabled ? kind : ""),
      collection: m.saved ? m.collection : "", advanced: m.state.i("searchAPI") >= 1,
      bounds: enabled && m.canBrowseDates && day > 0 ? SearchDay(key: day).range : [])
  }
  func clear() {
    day = 0
    query = ""
    author = ""
    kind = ""
    // The selected collection can remain the same after dismissing search.
    // The scope observer cancels only when the effective query changes.
  }
  func cancel() {
    job?.cancel()
    job = nil
    request = nil
    cursors = []
    items = []
    selected = 0
    more = false
    loading = false
    failure = ""
    dirty = false
  }
  func begin(_ key: Scope, in m: Model) {
    guard request != key else { return }
    cancel()
    guard key.active else { return }
    request = key
    load(m, delay: !key.term.isEmpty)
  }
  func refresh(_ m: Model) {
    guard request != nil else { return }
    if job != nil {
      dirty = true
      return
    }
    load(m, delay: true, refresh: true)
  }
  func older(_ m: Model) {
    guard more, next > 0 else { return }
    cursors.append(next)
    load(m)
  }
  func newer(_ m: Model, reverse: Bool = false) {
    guard !cursors.isEmpty else { return }
    cursors.removeLast()
    load(m, reverse: reverse)
  }
  func step(_ delta: Int, in m: Model) {
    guard !loading else { return }
    let target = index + delta
    if items.indices.contains(target) {
      selected = items[target].seq
    } else if delta > 0 {
      older(m)
    } else {
      newer(m, reverse: true)
    }
  }
  func retry(_ m: Model) { load(m) }
  func focusResult(_ seq: Int) {
    if items.contains(where: { $0.seq == seq }) { selected = seq }
  }
  private func load(_ m: Model, delay: Bool = false, refresh: Bool = false, reverse: Bool = false) {
    guard let key = request else { return }
    job?.cancel()
    dirty = false
    let params = key.params(before: cursors.last ?? 0)
    failure = ""
    if !refresh {
      loading = true
      items = []
      more = false
      selected = 0
    }
    job = Task { [weak self, weak m] in
      guard let m else { return }
      do {
        if delay { try await Task.sleep(for: .milliseconds(190)) }
        let response = try await m.api("search", params)
        guard !Task.isCancelled, let self, key == self.request, m.room == key.room,
          m.discussion.seq == key.thread
        else { return }
        let raw = response.list("messages")
        let messages =
          key.thread > 0 && !key.advanced ? raw.filter { $0.i("thread") == key.thread } : raw
        self.items = messages
        self.next = raw.last?.seq ?? 0
        self.more = (response["more"] as? Bool) ?? (raw.count == 100)
        if !refresh || !messages.contains(where: { $0.seq == self.selected }) {
          self.selected = (reverse ? messages.last : messages.first)?.seq ?? 0
        }
      } catch {
        guard !Task.isCancelled, let self, self.request == key else { return }
        self.items = []
        self.more = false
        self.selected = 0
        self.failure = m.describe(error)
      }
      guard let self, !Task.isCancelled else { return }
      self.loading = false
      self.job = nil
      if self.dirty { self.refresh(m) }
    }
  }
}

let messageFilters = [
  ("", "Все"), ("mentioned", "Упоминания"), ("comments", "Комментарии"),
  ("media", "Медиа"), ("audio", "Аудио"), ("files", "Файлы"), ("links", "Ссылки"),
  ("polls", "Опросы"), ("tasks", "Списки дел"), ("pinned", "Закреплённые"),
]

struct ConversationSearchBar: View {
  @EnvironmentObject var m: Model
  @ObservedObject var find: ConversationSearch
  let scope: ConversationSearch.Scope
  @FocusState private var focused: Bool
  let filters = messageFilters
  private var authors: [String] {
    var ids = Set(m.current.list("people").map { $0.s("uid") })
    for item in m.entries(m.room) where !item.b("deleted") {
      ids.insert(item.s("uid"))
    }
    if !find.author.isEmpty { ids.insert(find.author) }
    return ids.sorted { a, b in
      if a == m.me || b == m.me { return a == m.me && b != m.me }
      return m.user(a).s("name").localizedStandardCompare(m.user(b).s("name")) == .orderedAscending
    }
  }
  private var hint: String {
    m.saved ? "Поиск в избранном" : m.inDiscussion ? "Поиск в ветке" : "Поиск в чате"
  }
  private func pickerLabel(_ text: String, icon: String, active: Bool) -> some View {
    HStack(spacing: 5) {
      Image(systemName: icon).foregroundStyle(active ? m.accent : Color.muted)
      Text(text).lineLimit(1).truncationMode(.tail)
      Image(systemName: "chevron.down").font(.system(size: 9, weight: .medium))
    }.font(.system(size: 12, weight: .medium))
      .foregroundStyle(active ? Color.text : Color.muted)
      .padding(.horizontal, 10).frame(height: 28)
      .background(
        active ? m.accent.opacity(0.14) : Color.surface, in: RoundedRectangle(cornerRadius: 9)
      )
      .contentShape(Rectangle())
  }
  private var authorLabel: String {
    find.author.isEmpty ? "Автор" : find.author == m.me ? "Я" : m.user(find.author).s("name")
  }
  private var categoryLabel: String {
    filters.first(where: { $0.0 == find.kind })?.1 ?? "Все"
  }
  var body: some View {
    VStack(spacing: 5) {
      HStack(spacing: 9) {
        Image(systemName: "magnifyingglass").foregroundStyle(Color.muted)
        TextField(hint, text: $find.query).textFieldStyle(.plain).focused($focused)
          .accessibilityLabel(hint)
          .onChange(of: m.searchThread, initial: true) { _, v in if v { focused = true } }
          .onChange(of: find.focus) { _, _ in focused = true }
          .onChange(of: focused) { _, v in if v && m.saved { m.searchThread = true } }
          .onSubmit { find.step(NSEvent.modifierFlags.contains(.shift) ? -1 : 1, in: m) }
        if m.canBrowseDates {
          if find.day > 0 {
            Button { m.showCalendar() } label: {
              Text(SearchDay(key: find.day).compact)
                .font(.system(size: 12, weight: .semibold)).foregroundStyle(m.accent)
                .padding(.horizontal, 8).frame(height: 28)
                .background(m.accent.opacity(0.12), in: RoundedRectangle(cornerRadius: 9))
            }.fixedSize().help("Изменить дату")
          } else {
            Icon("calendar", "Поиск по дате") { m.showCalendar() }
          }
        }
        if scope.active {
          Text(
            find.loading
              ? "…"
              : find.items.isEmpty
                ? "0" : "\(find.index+1) / \(find.items.count)" + (find.more ? "+" : "")
          )
          .monospacedDigit().foregroundStyle(Color.muted).font(.system(size: 12)).fixedSize()
          Icon("chevron.up", "Результат старше  ⌘G") { find.step(1, in: m) }.disabled(
            !find.canStepOlder)
          Icon("chevron.down", "Результат новее  ⇧⌘G") { find.step(-1, in: m) }.disabled(
            !find.canStepNewer)
        }
        Icon("xmark", "Закрыть поиск") {
          find.clear()
          m.searchThread = false
          focused = false
          m.composerFocus += 1
        }
      }.padding(.horizontal, 12).frame(height: 38).background(
        Color.surface, in: RoundedRectangle(cornerRadius: 12))
      if scope.advanced && !m.saved || find.more || find.newer {
        HStack(spacing: 10) {
          if scope.advanced && !m.saved {
            Menu {
              Picker("Автор сообщения", selection: $find.author) {
                Text("Все авторы").tag("")
                ForEach(authors, id: \.self) { uid in
                  let person = m.user(uid)
                  Text((uid == m.me ? "Я" : person.s("name")) + " · @" + person.s("nick")).tag(uid)
                }
              }.pickerStyle(.inline)
            } label: {
              pickerLabel(authorLabel, icon: "person", active: !find.author.isEmpty)
            }.menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).frame(
              maxWidth: 155, alignment: .leading
            )
            .fixedSize(horizontal: false, vertical: true).accessibilityLabel("Автор сообщения")
            .accessibilityValue(authorLabel)
            Menu {
              Picker("Тип сообщения", selection: $find.kind) {
                ForEach(filters.filter { !m.inDiscussion || $0.0 != "comments" }, id: \.0) { type in
                  Text(type.1).tag(type.0)
                }
              }.pickerStyle(.inline)
            } label: {
              pickerLabel(categoryLabel, icon: "slider.horizontal.3", active: !find.kind.isEmpty)
            }.menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).frame(
              maxWidth: 155, alignment: .leading
            )
            .fixedSize(horizontal: false, vertical: true).accessibilityLabel("Тип сообщения")
            .accessibilityValue(categoryLabel)
          }
          Spacer(minLength: 0)
          if find.more {
            Button {
              find.older(m)
            } label: {
              Label("Раньше", systemImage: "chevron.up.2")
            }
            .foregroundStyle(m.accent).fixedSize().help("На страницу раньше")
          }
          if find.newer {
            Button {
              find.newer(m)
            } label: {
              Label("Новее", systemImage: "chevron.down.2")
            }
            .foregroundStyle(m.accent).fixedSize().help("На страницу новее")
          }
        }.font(.system(size: 12, weight: .medium)).frame(height: 30)
      }
    }.padding(.horizontal, 18).padding(.top, 8).padding(.bottom, 4)
  }
}

struct ConversationSearchNotice: View {
  @EnvironmentObject var m: Model
  @ObservedObject var find: ConversationSearch
  var body: some View {
    VStack(spacing: 9) {
      if find.loading {
        ProgressView().controlSize(.small)
        Text("Ищем…")
      } else if !find.failure.isEmpty {
        Text(find.failure).multilineTextAlignment(.center)
        Button("Повторить поиск") { find.retry(m) }.foregroundStyle(m.accent)
      } else {
        Label("Ничего не найдено", systemImage: "magnifyingglass")
        Text("Измените запрос или фильтры").font(.caption)
      }
    }.foregroundStyle(Color.muted).padding(18).background(
      Color.sidebar, in: RoundedRectangle(cornerRadius: 15))
  }
}
