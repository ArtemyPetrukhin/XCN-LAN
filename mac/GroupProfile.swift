import SwiftUI

private struct BadgeTone {
  let id: String, name: String, top: String, bottom: String
  var gradient: LinearGradient {
    LinearGradient(
      colors: [Color(hex: top), Color(hex: bottom)], startPoint: .topLeading,
      endPoint: .bottomTrailing)
  }
}
private let badgeTones: [BadgeTone] = [
  .init(id: "mint", name: "Мята", top: "A0F5D5", bottom: "53C6B0"),
  .init(id: "sky", name: "Небо", top: "BBE5FF", bottom: "649EFA"),
  .init(id: "violet", name: "Сирень", top: "E4CAFF", bottom: "A288F0"),
  .init(id: "coral", name: "Коралл", top: "FFC9AE", bottom: "FA8178"),
  .init(id: "amber", name: "Мёд", top: "FFE7A1", bottom: "EFA34F"),
  .init(id: "rose", name: "Роза", top: "FFD6EE", bottom: "EE8EB5"),
  .init(id: "ice", name: "Лёд", top: "EDF2FC", bottom: "9FADCB"),
]
private let badgeSymbols = [
  ("🏕️", "Поход"), ("🎬", "Кино"), ("☕", "Кофе"), ("🍕", "Еда"), ("🚲", "Велосипед"), ("🎮", "Игры"),
  ("🪩", "Вечеринка"), ("🎧", "Музыка"), ("🛠️", "Мастерская"), ("✨", "Искры"), ("🌊", "Волна"),
  ("💬", "Общение"),
]

struct GroupBadge: View {
  let room: Obj
  let size: CGFloat
  var body: some View {
    let tone = badgeTones.first { $0.id == room.s("tone") } ?? badgeTones[0]
    let symbol = room.s("symbol")
    let initials = room.s("title").split(whereSeparator: \.isWhitespace).prefix(2).map {
      String($0.prefix(1))
    }.joined().uppercased()
    Circle().fill(tone.gradient).frame(width: size, height: size).overlay {
      Text(symbol.isEmpty ? (initials.isEmpty ? "?" : initials) : symbol)
        .font(.system(size: size * (symbol.isEmpty ? 0.34 : 0.52), weight: .bold))
        .lineLimit(1).minimumScaleFactor(0.7).foregroundStyle(Color(hex: "192030"))
    }.accessibilityHidden(true)
  }
}

struct GroupCard: Equatable {
  var title, about, tone, symbol: String
  init(_ room: Obj) {
    title = room.s("title")
    about = room.s("about")
    tone = room.s("tone")
    symbol = room.s("symbol")
  }
  var cleaned: GroupCard {
    var result = self
    result.title = title.trimmingCharacters(in: .whitespacesAndNewlines)
    result.about = about.trimmingCharacters(in: .whitespacesAndNewlines)
    return result
  }
  var valid: Bool {
    (1...64).contains(title.unicodeScalars.count) && about.unicodeScalars.count <= 180
      && about.components(separatedBy: "\n").count <= 4
  }
  func apply(to room: Obj) -> Obj {
    room.merging(["title": title, "about": about, "tone": tone, "symbol": symbol]) { _, new in new }
  }
}

extension Model {
  func canEditGroup(_ room: Obj) -> Bool {
    state.i("groupAPI") > 0 && room.s("kind") == "group" && room.s("role") == "admin"
      && room.id != "general"
  }
  func saveGroupProfile(_ room: Obj, card: GroupCard) async throws {
    guard canEditGroup(chat(room.id)) else { throw Problem("Группа недоступна для редактирования") }
    var data: Obj = ["room": room.id, "base": room.i("groupVersion")]
    data = card.cleaned.apply(to: data)
    _ = try await api("groupProfile", data)
    sync()
  }
}

struct GroupEditor: View {
  @EnvironmentObject var m: Model
  @State private var original: Obj
  @State private var draft: GroupCard
  @State private var warning = ""
  @State private var busy = false
  @State private var open = true
  init(initial: Obj) {
    _original = State(initialValue: initial)
    _draft = State(initialValue: GroupCard(initial))
  }
  private var current: Obj { m.chat(original.id) }
  private var changed: Bool { draft.cleaned != GroupCard(original) }
  private var conflict: Bool { current.i("groupVersion") != original.i("groupVersion") }
  private func finish() { m.modal = original.id == m.room && !current.isEmpty ? "info" : "" }
  private func save() {
    guard !busy && changed && draft.cleaned.valid else { return }
    let source = conflict ? current : original
    let card = draft.cleaned
    busy = true
    warning = ""
    Task {
      defer { busy = false }
      do {
        try await m.saveGroupProfile(source, card: card)
        if open && m.modal == "groupProfile" { finish() }
      } catch {
        warning = m.describe(error)
        m.sync()
      }
    }
  }
  var body: some View {
    if m.canEditGroup(current) && current.id == m.room {
      VStack(spacing: 9) {
        ScrollView {
          VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 14) {
              GroupAvatar(room: draft.apply(to: current), size: 54)
              VStack(alignment: .leading, spacing: 6) {
                caption("Название", draft.cleaned.title, 64)
                TextField("Название группы", text: $draft.title).field()
              }
            }
            VStack(alignment: .leading, spacing: 6) {
              caption("Описание", draft.cleaned.about, 180)
              TextField("Для чего эта группа?", text: $draft.about, axis: .vertical)
                .textFieldStyle(.plain).font(.system(size: 14)).lineLimit(2...4).padding(8)
                .background(Color.surface, in: RoundedRectangle(cornerRadius: 11))
              if draft.cleaned.about.components(separatedBy: "\n").count > 4 {
                Text("Оставьте до четырёх строк").font(.caption).foregroundStyle(Color.danger)
              }
            }
            colors
            symbols
            if conflict && !busy { comparison }
            if !warning.isEmpty {
              Text(warning).foregroundStyle(Color.danger).font(.system(size: 13))
            }
          }.padding(.horizontal, 2).disabled(busy)
        }.frame(maxHeight: conflict || !warning.isEmpty ? 490 : 358)
        HStack(spacing: 16) {
          Button("Отмена") { finish() }.frame(width: 98).foregroundStyle(m.accent)
          Big(busy ? "Сохраняем…" : conflict ? "Сохранить мой вариант" : "Сохранить") { save() }
            .disabled(!changed || !draft.cleaned.valid || busy)
        }
      }.onDisappear { open = false }
    } else {
      Text(current.isEmpty ? "Группа недоступна." : "Вы больше не администратор этой группы.")
      Big("Готово") { finish() }
    }
  }
  private func caption(_ title: String, _ text: String, _ maximum: Int) -> some View {
    HStack {
      Text(title).fontWeight(.semibold)
      Spacer()
      Text("\(text.unicodeScalars.count) / \(maximum)").foregroundStyle(
        text.unicodeScalars.count > maximum ? Color.danger : Color.muted)
    }.font(.system(size: 13))
  }
  private var colors: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text("Цвет значка").font(.system(size: 14, weight: .semibold))
      HStack(spacing: 6) {
        Button {
          draft.tone = ""
          draft.symbol = ""
        } label: {
          Image(systemName: "person.2.fill").frame(width: 30, height: 30).background(
            Color.surface, in: Circle()
          )
          .overlay { if draft.tone.isEmpty { Circle().stroke(m.accent, lineWidth: 2).padding(-3) } }
          .frame(maxWidth: .infinity, minHeight: 40)
        }.accessibilityLabel("Коллаж участников").help("Коллаж участников")
        ForEach(badgeTones, id: \.id) { item in
          Button {
            draft.tone = item.id
          } label: {
            Circle().fill(item.gradient).frame(width: 30, height: 30).overlay {
              if draft.tone == item.id {
                Image(systemName: "checkmark").bold().foregroundStyle(Color(hex: "192030"))
                Circle().stroke(m.accent, lineWidth: 2).padding(-3)
              }
            }.frame(maxWidth: .infinity, minHeight: 40)
          }.accessibilityLabel(item.name).help(item.name)
            .accessibilityAddTraits(draft.tone == item.id ? .isSelected : [])
        }
      }
    }
  }
  private var symbols: some View {
    VStack(alignment: .leading, spacing: 7) {
      HStack {
        Text("Символ").font(.system(size: 14, weight: .semibold))
        Spacer()
        if !draft.symbol.isEmpty {
          Button("Оставить буквы") { draft.symbol = "" }.font(.system(size: 13)).foregroundStyle(
            m.accent)
        }
      }
      LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 6), spacing: 4)
      {
        ForEach(badgeSymbols.indices, id: \.self) { index in
          let item = badgeSymbols[index]
          Button {
            if draft.tone.isEmpty { draft.tone = "mint" }
            draft.symbol = draft.symbol == item.0 ? "" : item.0
          } label: {
            Text(item.0).font(.system(size: 22)).frame(maxWidth: .infinity, minHeight: 36)
              .contentShape(Rectangle())
              .overlay {
                if draft.symbol == item.0 {
                  RoundedRectangle(cornerRadius: 10).strokeBorder(m.accent, lineWidth: 2)
                }
              }
          }.accessibilityLabel(item.1).help(item.1)
            .accessibilityAddTraits(draft.symbol == item.0 ? .isSelected : [])
        }
      }.padding(3).background(Color.surface, in: RoundedRectangle(cornerRadius: 13))
    }
  }
  private var comparison: some View {
    VStack(alignment: .leading, spacing: 9) {
      Text("Карточка изменилась").fontWeight(.semibold)
      HStack {
        GroupAvatar(room: current, size: 42)
        VStack(alignment: .leading) {
          Text(current.s("title")).fontWeight(.semibold)
          Text(current.s("about").isEmpty ? "Без описания" : current.s("about")).foregroundStyle(
            Color.muted)
        }
      }
      Button("Загрузить изменения") {
        original = current
        draft = GroupCard(current)
        warning = ""
      }.foregroundStyle(m.accent)
    }.font(.system(size: 13)).padding(12).frame(maxWidth: .infinity, alignment: .leading)
      .background(Color.surface, in: RoundedRectangle(cornerRadius: 13))
  }
}
