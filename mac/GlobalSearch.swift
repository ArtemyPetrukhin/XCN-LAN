import SwiftUI

extension Model {
  var canSearchAll: Bool { canJump && state.i("globalSearchAPI") >= 1 }
}

@MainActor final class GlobalSearch: ObservableObject {
  enum Scope: String, CaseIterable {
    case all = "Всё"
    case messages = "Сообщения"
    case people = "Люди"
    case chats = "Чаты"
  }
  struct Query: Equatable {
    let term: String
    let scope: Scope
    let kind: String
    let device: String
    var active: Bool { !term.isEmpty && (scope == .all || scope == .messages) }
    var people: Bool { term.isEmpty || scope == .all || scope == .people }
    var chats: Bool { term.isEmpty || scope == .all || scope == .chats }
  }
  @Published var scope = Scope.all
  @Published var kind = ""
  @Published private(set) var selected = 0
  @Published private(set) var hits: [Obj] = []
  @Published private(set) var more = false
  @Published private(set) var failure = ""
  @Published private(set) var loading = false
  private(set) var request: Query?
  private var job: Task<Void, Never>?
  private var cursors: [Int] = []
  private var next = 0
  private var dirty = false
  var page: Int { cursors.count + 1 }
  var newer: Bool { !cursors.isEmpty }
  func query(_ m: Model) -> Query {
    let term = m.canSearchAll ? m.search.trimmingCharacters(in: .whitespacesAndNewlines) : ""
    return Query(
      term: term, scope: scope, kind: scope == .messages ? kind : "", device: m.state.s("device"))
  }
  func reset() {
    job?.cancel()
    job = nil
    request = nil
    cursors.removeAll()
    hits = []
    selected = 0
    more = false
    loading = false
    failure = ""
    dirty = false
  }
  func begin(_ m: Model) {
    let key = query(m)
    guard key != request else { return }
    reset()
    if key.term.isEmpty {
      scope = .all
      kind = ""
      return
    }
    guard key.active else { return }
    request = key
    load(m, delay: true)
  }
  func sync(_ m: Model) {
    guard request != nil, request == query(m) else { return }
    // Revoking access can leave the message revision unchanged. Remove
    // private previews now, before the next search response is available.
    let allowed = Set(m.rooms.map(\.id))
    let deleted = Set(m.messages.lazy.filter { $0.b("deleted") }.map(\.seq))
    let visible = hits.filter { allowed.contains($0.s("room")) && !deleted.contains($0.seq) }
    if visible.count != hits.count {
      hits = visible
      if !hits.contains(where: { $0.seq == selected }) { selected = 0 }
    }
    if job != nil { dirty = true } else { load(m, delay: true, refresh: true) }
  }
  func turn(_ m: Model, newer: Bool) {
    guard !loading else { return }
    if newer {
      guard !cursors.isEmpty else { return }
      cursors.removeLast()
    } else {
      guard more, next > 0 else { return }
      cursors.append(next)
    }
    load(m, select: newer ? -1 : 1)
  }
  func step(_ amount: Int, in m: Model) {
    guard !loading, !hits.isEmpty else { return }
    let index = hits.firstIndex(where: { $0.seq == selected }) ?? (amount > 0 ? -1 : hits.count)
    if hits.indices.contains(index + amount) {
      selected = hits[index + amount].seq
    } else {
      turn(m, newer: amount < 0)
    }
  }
  func open(_ hit: Obj, in m: Model) {
    let id = hit.s("room")
    guard request == query(m), let key = request, hit.seq > 0, !m.chat(id).isEmpty,
      hits.contains(where: { $0.seq == hit.seq })
    else { return }
    selected = hit.seq
    if m.room != id || m.inDiscussion {
      m.show(id)
      // A saved hit still belongs to the search results in the first tab.
      m.tab = 0
    }
    m.finding = false
    m.focusSearch = false
    m.openMessage(hit.seq, source: .global, phrase: key.term)
  }
  func submit(_ m: Model) {
    let key = query(m)
    let matches = request == key ? hits : []
    if let selected = matches.first(where: { $0.seq == self.selected }) {
      open(selected, in: m)
    } else if key.people, !m.search.isEmpty, let person = m.people(m.search).first {
      m.startChat([person.id])
    } else if key.chats, let chat = m.visible.first {
      m.openChat(chat.id)
    } else if let first = matches.first {
      open(first, in: m)
    }
  }
  func retry(_ m: Model) { load(m) }
  private func load(_ m: Model, delay: Bool = false, refresh: Bool = false, select: Int = 0) {
    guard let key = request else { return }
    job?.cancel()
    dirty = false
    failure = ""
    let before = cursors.last ?? 0
    if !refresh {
      loading = true
      selected = 0
      hits = []
      more = false
    }
    job = Task { [weak self, weak m] in
      guard let m else { return }
      do {
        if delay { try await Task.sleep(for: .milliseconds(220)) }
        let response = try await m.api(
          "searchAll", ["query": key.term, "filter": key.kind, "before": before])
        guard !Task.isCancelled, let self, self.request == key, self.query(m) == key else { return }
        let raw = response.list("messages")
        let allowed = Set(m.rooms.map(\.id))
        let deleted = Set(m.messages.lazy.filter { $0.b("deleted") }.map(\.seq))
        let hits = raw.filter { allowed.contains($0.s("room")) && !deleted.contains($0.seq) }
        self.hits = hits
        self.next = raw.last?.seq ?? 0
        self.more = response.b("more") && self.next != 0
        if select != 0 {
          self.selected = (select > 0 ? hits.first : hits.last)?.seq ?? 0
        } else if !hits.contains(where: { $0.seq == self.selected }) {
          self.selected = 0
        }
      } catch {
        guard !Task.isCancelled, let self, self.request == key else { return }
        self.failure = m.describe(error)
        self.hits = []
        self.more = false
        self.selected = 0
      }
      guard !Task.isCancelled, let self else { return }
      self.loading = false
      self.job = nil
      if self.dirty { self.sync(m) }
    }
  }
}

struct GlobalScopes: View {
  @EnvironmentObject var m: Model
  @ObservedObject var find: GlobalSearch
  var body: some View {
    HStack(spacing: 2) {
      ForEach(GlobalSearch.Scope.allCases, id: \.self) { item in
        Button {
          find.scope = item
        } label: {
          Text(item.rawValue).font(.system(size: 12, weight: .medium))
            .lineLimit(1).minimumScaleFactor(0.9).fixedSize(horizontal: true, vertical: false)
            .frame(maxWidth: .infinity).frame(height: 27)
            .foregroundStyle(find.scope == item ? Color.text : Color.muted)
            .background(
              find.scope == item ? Color.selected : Color.clear,
              in: RoundedRectangle(cornerRadius: 8)
            )
            .contentShape(Rectangle())
        }.accessibilityAddTraits(find.scope == item ? .isSelected : [])
      }
    }.padding(3).background(Color.surface, in: RoundedRectangle(cornerRadius: 11)).padding(
      .horizontal, 13)
  }
}

struct GlobalResultsTitle: View {
  @EnvironmentObject var m: Model
  @ObservedObject var find: GlobalSearch
  var body: some View {
    VStack(spacing: 3) {
      HStack {
        Text("Сообщения").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.muted)
        Spacer(minLength: 4)
        if find.scope == .messages {
          Menu {
            ForEach(messageFilters, id: \.0) { id, label in
              Button {
                find.kind = id
              } label: {
                if find.kind == id { Label(label, systemImage: "checkmark") } else { Text(label) }
              }
            }
          } label: {
            HStack(spacing: 4) {
              Text(messageFilters.first { $0.0 == find.kind }?.1 ?? "Все").lineLimit(1)
              Image(systemName: "chevron.down").font(.system(size: 10))
            }.font(.system(size: 12)).padding(.horizontal, 8).frame(height: 25)
              .foregroundStyle(m.accent).background(
                Color.surface, in: RoundedRectangle(cornerRadius: 9))
          }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().accessibilityLabel(
            "Тип сообщения во всех чатах")
        }
      }.padding(.horizontal, 8).frame(height: 29)
      if find.more || find.newer {
        HStack {
          Button("‹  Новее") { find.turn(m, newer: true) }.disabled(!find.newer || find.loading)
          Spacer()
          Text("Стр. \(find.page)").foregroundStyle(Color.muted)
          Spacer()
          Button("Раньше  ›") { find.turn(m, newer: false) }.disabled(!find.more || find.loading)
        }.font(.system(size: 12, weight: .medium)).foregroundStyle(m.accent)
          .padding(.horizontal, 10).frame(height: 30)
          .background(Color.surface, in: RoundedRectangle(cornerRadius: 9))
      }
    }.padding(.vertical, 4).background(Color.sidebar)
  }
}

struct GlobalStatus: View {
  @EnvironmentObject var m: Model
  @ObservedObject var find: GlobalSearch
  var body: some View {
    VStack(spacing: 10) {
      if find.loading {
        Text("Ищем в переписке…")
      } else if !find.failure.isEmpty {
        Text(find.failure)
        Button("Повторить поиск") { find.retry(m) }.foregroundStyle(m.accent)
      } else {
        Text("Ничего не найдено")
      }
    }.font(.system(size: 13)).foregroundStyle(Color.muted)
      .padding(15).frame(maxWidth: .infinity)
  }
}

struct GlobalHitRow: View {
  @EnvironmentObject var m: Model
  @ObservedObject var find: GlobalSearch
  let hit: Obj
  @State private var hover = false
  private var snippet: AttributedString {
    var value = AttributedString(hit.s("lead"))
    var match = AttributedString(hit.s("match"))
    match.font = .system(size: 13, weight: .semibold)
    match.backgroundColor = m.accent.opacity(0.25)
    value.append(match)
    value.append(AttributedString(hit.s("tail")))
    return value
  }
  private func detail(_ room: Obj) -> String {
    let field = ["option": "Опрос", "task": "Список дел", "filename": "Файл"][hit.s("field")] ?? ""
    let author = hit.s("uid") == m.me ? "Вы" : m.user(hit.s("uid")).s("name")
    return [room.b("archive") ? "Архив" : "", hit.i("thread") > 0 ? "Ветка" : "", field, author]
      .filter { !$0.isEmpty }.joined(separator: " · ")
  }
  var body: some View {
    let room = m.chat(hit.s("room"))
    let saved = room.s("kind") == "saved"
    let selected = find.selected == hit.seq
    if !room.isEmpty {
      Button {
        find.open(hit, in: m)
      } label: {
        HStack(alignment: .top, spacing: 10) {
          if saved {
            Image(systemName: "bookmark").foregroundStyle(m.accent).frame(width: 36, height: 36)
              .background(m.accent.opacity(0.14), in: Circle())
          } else {
            GroupAvatar(room: room, size: 36)
          }
          VStack(alignment: .leading, spacing: 3) {
            HStack {
              Text(saved ? "Избранное" : m.title(room)).font(.system(size: 14, weight: .semibold))
              Spacer(minLength: 3)
              Text(clockText(hit, short: true)).foregroundStyle(Color.muted).font(.system(size: 11)).fixedSize()
            }.lineLimit(1)
            Text(detail(room)).font(.system(size: 12)).foregroundStyle(Color.muted).lineLimit(1)
            Text(snippet).font(.system(size: 13)).lineLimit(2).multilineTextAlignment(.leading)
          }
        }.padding(10).frame(maxWidth: .infinity, alignment: .leading)
          .background(
            selected ? Color.selected : hover ? Color.surface : .clear,
            in: RoundedRectangle(cornerRadius: 12)
          )
          .contentShape(Rectangle())
      }.onHover { hover = $0 }.accessibilityAddTraits(selected ? .isSelected : [])
    }
  }
}
