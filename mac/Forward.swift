import SwiftUI

struct ForwardTarget: Identifiable {
  let id: String
  let room: Obj
  let name: String
  let detail: String
  let person: String
  let recent: Int

  var destination: Obj {
    if room.isEmpty { return ["to": id] }
    var params: Obj = ["room": id]
    if let version = room["rosterVersion"] { params["rosterVersion"] = version }
    return params
  }
  @MainActor func changed(_ m: Model) -> Bool {
    if room.isEmpty { return m.user(id).isEmpty || m.user(id).s("name") != name }
    let latest = m.chat(id)
    return latest.isEmpty || latest.i("rosterVersion") != room.i("rosterVersion")
      || m.title(latest) != name
  }
}

extension Model {
  var forwardOptions: [Obj] {
    if let jump { return jump.items }
    if let find = conversationSearch, find.request?.active == true && (searchThread || saved) {
      return find.items
    }
    if saved && !collection.isEmpty { return timeline.filter { $0.s("collection") == collection } }
    return timeline
  }
  func beginForward(_ items: [Obj]) {
    guard state.i("forwardAPI") > 0, let first = items.first, items.count <= 20,
      items.allSatisfy({ !$0.b("deleted") && $0.s("room") == room && $0.seq > 0 })
    else { return }
    let selected = Set(items.map(\.seq))
    var choices = forwardOptions.filter {
      !$0.b("deleted") && $0.i("thread") == first.i("thread") && !selected.contains($0.seq)
    }
    choices.append(contentsOf: items)
    choices.sort { $0.seq < $1.seq }
    let i = choices.firstIndex { $0.seq == first.seq } ?? 0
    let nearby = choices.enumerated().filter {
      abs($0.offset - i) <= 50 || selected.contains($0.element.seq)
    }.map(\.element)
    let session = ForwardSession(source: first.s("room"), ids: items.map(\.seq), choices: nearby)
    notice = ""
    menuSeq = 0
    forwarding = session
    modal = "forward"
    Task { await session.load(self) }
  }

  func forwardTargets(source: String, query: String) -> [ForwardTarget] {
    var peopleByID = Dictionary(uniqueKeysWithValues: users.map { ($0.id, $0) })
    peopleByID.removeValue(forKey: me)
    var result = [ForwardTarget]()
    for r in rooms where r.id != me {
      let group = r.s("kind") == "group"
      let uid = group ? "" : (r.list("people").first { $0.s("uid") != me }?.s("uid") ?? "")
      let u = peopleByID.removeValue(forKey: uid) ?? [:]
      if source == r.id { continue }
      let name = group ? r.s("title") : u.s("name")
      let info = group ? "Участников · \(r.list("people").count)" : "@" + u.s("nick")
      result.append(
        ForwardTarget(
          id: r.id, room: r, name: name, detail: (r.b("archive") ? "В архиве · " : "") + info,
          person: uid, recent: book.rooms[r.id]?.entries.last?.seq ?? 0))
    }
    result.sort { a, b in
      if a.room.b("archive") != b.room.b("archive") { return b.room.b("archive") }
      if a.room.i("pinRank") != b.room.i("pinRank") {
        return a.room.i("pinRank") > b.room.i("pinRank")
      }
      if a.recent != b.recent { return a.recent > b.recent }
      return a.name.localizedStandardCompare(b.name) == .orderedAscending
    }
    for u in peopleByID.values.sorted(by: {
      $0.s("name").localizedStandardCompare($1.s("name")) == .orderedAscending
    }) {
      result.append(
        ForwardTarget(
          id: u.id, room: [:], name: u.s("name"), detail: "@" + u.s("nick"), person: u.id, recent: 0
        ))
    }
    let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
    return result.filter {
      q.isEmpty || ($0.name + " " + $0.detail).localizedCaseInsensitiveContains(q)
    }
  }
}

@MainActor final class ForwardSession: ObservableObject, Identifiable {
  let id = UUID()
  let source: String
  let choices: [Obj]
  @Published private(set) var ids: [Int]
  @Published var marked: Set<Int>?
  @Published var comment = ""
  @Published var silent = false
  @Published var hideAuthor = false
  @Published var target: ForwardTarget?
  @Published private(set) var snapshot: Obj = [:]
  @Published private(set) var issue = ""
  @Published private(set) var loading = false
  @Published private(set) var busy = false
  @Published private(set) var retry: Obj?
  init(source: String, ids: [Int], choices: [Obj]) {
    self.choices = choices
    self.source = source
    self.ids = ids
  }
  var locked: Bool { busy || retry != nil }
  var tooLong: Bool {
    comment.trimmingCharacters(in: .whitespacesAndNewlines).unicodeScalars.count > 1000
  }
  var items: [Obj] { snapshot.list("items") }
  var canHide: Bool { items.contains { !$0.s("forwardAuthor").isEmpty } }
  func canSend(_ m: Model) -> Bool {
    guard let target, !busy, !loading else { return false }
    return retry != nil || (!snapshot.s("stamp").isEmpty && !tooLong && !target.changed(m))
  }
  func select(_ choice: ForwardTarget?) {
    guard !locked else { return }
    target = choice
    if !snapshot.isEmpty { issue = "" }
  }
  func toggle(_ seq: Int) {
    guard var value = marked, choices.contains(where: { $0.seq == seq }) else { return }
    if value.contains(seq) { value.remove(seq) } else if value.count < 20 { value.insert(seq) }
    marked = value
  }
  func applySelection(_ m: Model) async {
    guard !locked, !loading, let value = marked, (1...20).contains(value.count) else { return }
    marked = nil
    ids = value.sorted()
    await load(m)
  }
  func load(_ m: Model) async {
    guard !loading, !locked, m.forwarding === self else { return }
    loading = true
    snapshot = [:]
    issue = ""
    defer { loading = false }
    do {
      let result = try await m.api("forwardPreview", ["ids": ids])
      if m.forwarding === self { snapshot = result }
    } catch { issue = m.describe(error) }
  }
  func send(_ m: Model) async {
    guard let target, canSend(m), m.forwarding === self else { return }
    var request: Obj = [
      "cid": UUID().uuidString, "ids": ids, "stamp": snapshot.s("stamp"),
      "comment": comment.trimmingCharacters(in: .whitespacesAndNewlines), "hideAuthor": hideAuthor,
      "silent": silent,
    ]
    request.merge(target.destination) { _, v in v }
    if let retry { request = retry }
    busy = true
    issue = ""
    defer { busy = false }
    do {
      _ = try await m.api("forward", request)
      m.sync()
      if m.forwarding === self {
        m.modal = ""
        m.hint("Переслано · " + target.name)
      }
    } catch {
      guard m.forwarding === self else { return }
      if error is Problem {
        retry = nil
        snapshot = [:]
        issue = m.describe(error)
      } else {
        retry = request
        issue = "Ответ не получен. Повторная проверка не создаст копию."
      }
      m.sync()
    }
  }
}

struct ForwardSheet: View {
  @EnvironmentObject var m: Model
  @ObservedObject var session: ForwardSession
  @State private var query = ""
  @State private var cursor = 0
  @FocusState private var looking: Bool
  var body: some View {
    if session.marked != nil {
      selector
    } else if let target = session.target {
      review(target)
    } else {
      picker
    }
  }
  private var selector: some View {
    VStack(alignment: .leading, spacing: 9) {
      HStack {
        Button("Назад") { session.marked = nil }.foregroundStyle(m.accent)
        Spacer()
        Text("Выбрано · \(session.marked?.count ?? 0)/20").font(.system(size: 13)).foregroundStyle(
          Color.muted)
      }
      ScrollViewReader { scroll in
        ScrollView {
          LazyVStack(spacing: 2) {
            ForEach(session.choices, id: \.seq) { item in
              let selected = session.marked?.contains(item.seq) == true
              Button {
                session.toggle(item.seq)
              } label: {
                HStack(spacing: 10) {
                  Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(selected ? m.accent : Color.muted).font(.system(size: 19))
                  VStack(alignment: .leading, spacing: 3) {
                    Text(
                      (item.s("uid") == m.me ? "Вы" : m.user(item.s("uid")).s("name")) + " · "
                        + ChatClock.shared.stamp(item).compact
                    )
                    .font(.system(size: 12)).foregroundStyle(Color.muted)
                    Text(
                      [item.s("filename"), item.s("text")].filter { !$0.isEmpty }.joined(
                        separator: " · ")
                    )
                    .font(.system(size: 14))
                  }.lineLimit(1)
                  Spacer(minLength: 0)
                }.padding(.horizontal, 9).frame(minHeight: 50).contentShape(Rectangle())
              }.background(
                selected ? m.accent.opacity(0.1) : Color.clear,
                in: RoundedRectangle(cornerRadius: 12)
              )
              .disabled(!selected && session.marked?.count == 20)
              .accessibilityAddTraits(selected ? .isSelected : []).id(item.seq)
            }
          }
        }.frame(height: 275).onAppear {
          if let first = session.ids.first { scroll.scrollTo(first, anchor: .center) }
        }
      }
      Big("Выбрать получателя") { Task { await session.applySelection(m) } }
        .disabled(session.marked?.isEmpty != false || session.loading)
    }
  }
  private var picker: some View {
    let options = m.forwardTargets(source: session.source, query: query)
    return VStack(spacing: 8) {
      if session.choices.count > 1 {
        HStack {
          Text("Получатель").foregroundStyle(Color.muted)
          Spacer()
          Button {
            session.marked = Set(session.ids)
          } label: {
            Label(
              session.ids.count == 1 ? "Выбрать ещё" : "Выбрано · \(session.ids.count)",
              systemImage: "checklist")
          }.foregroundStyle(m.accent).disabled(session.loading)
        }.font(.system(size: 14, weight: .medium))
      }
      TextField("Чат, имя или @ник", text: $query).field().focused($looking)
        .onSubmit { if options.indices.contains(cursor) { session.select(options[cursor]) } }
        .onChange(of: query) { _, _ in cursor = 0 }
        .onKeyPress(.upArrow) {
          cursor = max(0, cursor - 1)
          return .handled
        }
        .onKeyPress(.downArrow) {
          cursor = min(max(0, options.count - 1), cursor + 1)
          return .handled
        }
      ScrollViewReader { scroll in
        ScrollView {
          LazyVStack(spacing: 2) {
            if options.isEmpty {
              Text("Нет подходящих получателей").foregroundStyle(Color.muted).padding()
            }
            ForEach(Array(options.enumerated()), id: \.element.id) { index, t in
              Button {
                session.select(t)
              } label: {
                row(t)
              }
              .background(
                index == cursor ? m.accent.opacity(0.1) : Color.clear,
                in: RoundedRectangle(cornerRadius: 11)
              )
              .onHover { if $0 { cursor = index } }.id(index)
            }
          }
        }.frame(height: 270)
          .onChange(of: cursor) { _, n in scroll.scrollTo(n) }
          .onChange(of: query) { _, _ in scroll.scrollTo(0, anchor: .top) }
      }
    }.onAppear { looking = true }
  }
  private func row(_ t: ForwardTarget, confirming: Bool = false) -> some View {
    HStack(spacing: 10) {
      if t.room.s("kind") == "group" {
        GroupAvatar(room: t.room, size: 38)
      } else {
        Avatar(uid: t.person, size: 38)
      }
      VStack(alignment: .leading, spacing: 4) {
        Text(t.name).font(.system(size: 14, weight: .semibold))
          .lineLimit(confirming ? 3 : 1)
          .fixedSize(horizontal: false, vertical: true)
        Text(t.detail).font(.system(size: 12)).foregroundStyle(Color.muted)
      }.lineLimit(1)
      Spacer(minLength: 0)
      Image(systemName: "chevron.right").font(.system(size: 13, weight: .medium)).foregroundStyle(
        Color.muted)
    }.padding(.horizontal, 10).frame(minHeight: 54).contentShape(Rectangle())
  }
  private func review(_ target: ForwardTarget) -> some View {
    let changed = target.changed(m) && session.retry == nil
    let problem =
      changed
      ? "Состав или название изменились. Выберите получателя заново."
      : session.tooLong ? "Комментарий до 1000 символов" : session.issue
    return VStack(alignment: .leading, spacing: 11) {
      Button {
        session.select(nil)
      } label: {
        row(target, confirming: true)
      }
      .background(Color.surface, in: RoundedRectangle(cornerRadius: 13)).disabled(session.locked)
      .help("Изменить получателя")
      if session.loading { ProgressView().controlSize(.small) }
      if !session.items.isEmpty {
        ScrollView {
          VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(session.items.enumerated()), id: \.offset) { _, item in
              preview(item)
            }
          }
        }.frame(maxHeight: 100)
        HStack(spacing: 14) {
          if session.canHide { Toggle("Скрыть автора", isOn: $session.hideAuthor) }
          Toggle("Без звука", isOn: $session.silent)
        }.toggleStyle(.switch).tint(m.accent).controlSize(.small).disabled(session.locked)
      }
      TextField("Добавить комментарий", text: $session.comment, axis: .vertical)
        .lineLimit(1...2).field().disabled(session.locked)
      if !problem.isEmpty {
        Text(problem).font(.system(size: 13)).foregroundStyle(Color.danger).fixedSize(
          horizontal: false, vertical: true)
      }
      if changed {
        Big("Выбрать заново") { session.select(nil) }
      } else if session.snapshot.isEmpty && !session.issue.isEmpty {
        Big("Обновить предпросмотр") { Task { await session.load(m) } }
      } else {
        Big(
          session.busy ? "Отправляем…" : session.retry == nil ? "Переслать" : "Проверить отправку"
        ) { Task { await session.send(m) } }
        .disabled(!session.canSend(m)).keyboardShortcut(.return, modifiers: .command)
      }
    }
  }
  private func summaryRow(_ title: String, _ status: String) -> some View {
    HStack(alignment: .firstTextBaseline) {
      Text(title).fixedSize(horizontal: false, vertical: true)
      Spacer(minLength: 7)
      Text(status).monospacedDigit().fontWeight(.medium)
    }.font(.system(size: 13)).foregroundStyle(Color.muted)
  }
  private func preview(_ item: Obj) -> some View {
    let author = item.s("forwardAuthor")
    let name = session.hideAuthor || author.isEmpty ? "Без имени" : m.user(author).s("name")
    let kind =
      item["tasks"] != nil ? " · Дела без имён" : item["options"] != nil ? " · Итоги без имён" : ""
    return VStack(alignment: .leading, spacing: 3) {
      Text(name + kind).foregroundStyle(m.accent).font(.system(size: 13, weight: .medium))
      Text([item.s("filename"), item.s("text")].filter { !$0.isEmpty }.joined(separator: " · "))
        .font(.system(size: 14)).fixedSize(horizontal: false, vertical: true)
      if let options = item["options"] as? [String], let counts = item["counts"] as? [Int] {
        ForEach(Array(options.enumerated()), id: \.offset) { i, option in
          summaryRow(option, counts.indices.contains(i) ? String(counts[i]) : "0")
        }
      }
      ForEach(Array(item.list("tasks").enumerated()), id: \.offset) { _, task in
        summaryRow(task.s("title"), task.b("done") ? "✓" : "○")
      }
    }.padding(.leading, 10).frame(maxWidth: .infinity, alignment: .leading)
      .overlay(alignment: .leading) { Capsule().fill(m.accent).frame(width: 3) }
  }
}
