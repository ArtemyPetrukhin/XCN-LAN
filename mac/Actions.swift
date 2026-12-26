import SwiftUI

let quickEmoji = [
  "❤️", "👍", "🔥", "😂", "👏", "😮", "🤝", "🥰", "🤣", "😁", "🙏", "👀", "🎉", "🤔", "🙌", "💯", "😍", "😢", "🤩",
  "🤗", "🥳", "😎", "🥲", "🤯", "⚡️", "😅", "🥹", "😡", "👌", "👎", "💔", "🫶", "⭐️", "😴", "☕️", "🚀",
]

struct MenuBounds: PreferenceKey {
  static var defaultValue: Anchor<CGRect>?
  static func reduce(value: inout Anchor<CGRect>?, nextValue: () -> Anchor<CGRect>?) {
    value = nextValue() ?? value
  }
}

struct ActionLine: View {
  @State private var hot = false
  var icon: String, label: String, keyboard: String, danger: Bool, action: () -> Void
  init(
    _ icon: String, _ label: String, _ keyboard: String = "", danger: Bool = false,
    _ action: @escaping () -> Void
  ) {
    self.icon = icon
    self.label = label
    self.keyboard = keyboard
    self.danger = danger
    self.action = action
  }
  var body: some View {
    Button(action: action) {
      HStack(spacing: 10) {
        Image(systemName: icon).font(.system(size: 14, weight: .medium)).frame(width: 21)
        Text(label).lineLimit(1).font(.system(size: 14, weight: .medium))
        Spacer()
        Text(keyboard).font(.system(size: 12)).foregroundStyle(Color.muted)
      }.foregroundStyle(danger ? Color.danger : Color.text).padding(.horizontal, 10).frame(
        height: 34
      )
      .background(Color.text.opacity(hot ? 0.085 : 0), in: RoundedRectangle(cornerRadius: 9))
      .contentShape(Rectangle())
    }.onHover { hot = $0 }
  }
}
struct EmojiChoice: View {
  @EnvironmentObject var m: Model
  @State var hover = false
  let symbol: String
  var active = false
  var action: () -> Void
  var body: some View {
    Button(action: action) {
      Text(symbol).font(.system(size: 21)).scaleEffect(hover ? 1.18 : 1)
        .frame(width: 32, height: 34).background(
          active ? m.accent.opacity(0.23) : Color.text.opacity(hover ? 0.065 : 0), in: Circle()
        ).contentShape(Rectangle())
    }.onHover { hover = $0 }.animation(.easeOut(duration: 0.12), value: hover)
  }
}
struct MessageMenu: View {
  @EnvironmentObject var m: Model
  @State var expanded = false
  let item: Obj
  let availableHeight: CGFloat
  func run(_ name: String, _ extra: Obj = [:]) {
    m.menuSeq = 0
    var data: Obj = ["room": m.room, "seq": item.seq]
    data.merge(extra) { _, v in v }
    m.action(name, data) { _ in if name == "save" { m.hint("Добавлено в избранное") } }
  }
  private var entries: some View {
    VStack(spacing: 2) {
      if !m.readOnly {
        HStack(spacing: 3) {
          ForEach(quickEmoji.prefix(6), id: \.self) { v in emoji(v) }
          Button {
            expanded.toggle()
          } label: {
            Image(systemName: expanded ? "chevron.up.circle.fill" : "chevron.down.circle.fill")
              .font(.system(size: 19)).foregroundStyle(Color.muted).frame(width: 29, height: 32)
          }.help("Все реакции")
        }.padding(.vertical, 3)
        if expanded {
          ScrollView {
            LazyVGrid(
              columns: Array(repeating: GridItem(.flexible(), spacing: 3), count: 6), spacing: 2
            ) {
              ForEach(quickEmoji.dropFirst(6), id: \.self) { v in emoji(v) }
            }
          }.frame(height: availableHeight < 560 ? 70 : 106)
        }
        Color.divider.frame(height: 1).padding(.vertical, 4).padding(.horizontal, 6)
        ActionLine("arrowshape.turn.up.left", "Ответить", "⌘R") { m.respond(item) }
        if !item.preview.isEmpty {
          ActionLine("text.quote", "Цитировать") { m.beginQuote(item) }
        }
        if !m.saved && !m.inDiscussion && item.i("thread") == 0 {
          ActionLine("bubble.left.and.bubble.right", "Открыть ветку") { m.openDiscussion(item) }
        }
      }
      if !m.readOnly && item.s("uid") == m.me && item.editable {
        ActionLine("pencil", item.editLabel, "⌘E") { m.respond(item, editMode: true) }
      }
      if m.state.i("forwardAPI") > 0 {
        ActionLine("arrowshape.turn.up.right", "Переслать", "⇧⌘F") { m.beginForward([item]) }
      }
      ActionLine("doc.on.doc", "Копировать") {
        copyText(item.preview)
        m.menuSeq = 0
      }
      if m.addressForMessage(item) != nil {
        ActionLine("link", "Скопировать ссылку") { m.copyMessageAddress(item) }
      }
      if !item.s("file").isEmpty {
        ActionLine("arrow.down.circle", "Скачать") {
          m.menuSeq = 0
          m.download(item)
        }
      }
      if !m.saved && m.state.i("laterAPI") > 0 && item.seq > 0 {
        let r = m.current
        let same = r.laterMark.seq == item.seq
        let name = same ? "Снять отметку" : r["later"] == nil ? "Вернуться позже" : "Перенести отметку"
        ActionLine(same ? "flag.slash" : "flag", name) {
          m.changeLater(r, seq: same ? 0 : item.seq)
        }
      }
      if !m.saved {
        ActionLine("bookmark", "В избранное") {
          run("save", ["room": m.me, "cid": UUID().uuidString])
        }
      } else {
        Menu("В подборку") {
          ForEach([""] + m.collections, id: \.self) { x in
            Button(x.isEmpty ? "Без подборки" : x) { run("collection", m.collectionMove(item, to: x)) }
          }
          Button("Новая подборка…") {
            m.editCollection(item: item)
          }
        }.menuStyle(.borderlessButton).padding(.horizontal, 12).frame(height: 34)
      }
      if (!m.readOnly || item.b("pin"))
        && (m.current.s("kind") != "group" || m.current.s("role") == "admin")
      {
        ActionLine(item.b("pin") ? "pin.slash" : "pin", item.b("pin") ? "Открепить" : "Закрепить") {
          run("pin", ["value": !item.b("pin")])
        }
      }
      if !m.readOnly && item.s("uid") == m.me {
        Color.divider.frame(height: 1).padding(.vertical, 3).padding(.horizontal, 6)
        ActionLine("trash", "Удалить", danger: true) {
          m.menuSeq = 0
          if confirm(
            "Удалить сообщение?",
            m.saved ? "Запись исчезнет из избранного." : "Оно исчезнет у всех в чате.")
          {
            run("delete")
          }
        }
      }
    }
  }
  var body: some View {
    // At minimum window height an expanded picker or file row may otherwise
    // push the last action past the bottom of the window.
    ViewThatFits(in: .vertical) {
      entries.fixedSize(horizontal: false, vertical: true)
      ScrollView { entries }
    }
    .padding(7).frame(width: 258).background(Color.sidebar, in: RoundedRectangle(cornerRadius: 17))
      .overlay { RoundedRectangle(cornerRadius: 17).strokeBorder(Color.text.opacity(0.12)) }
      .compositingGroup().shadow(color: .black.opacity(0.35), radius: 21, y: 8)
  }
  func emoji(_ value: String) -> some View {
    EmojiChoice(symbol: value, active: item.obj("reactions").s(m.me) == value) {
      run("react", ["emoji": value])
    }
  }
}
struct MessageActionsOverlay: ViewModifier {
  @EnvironmentObject var m: Model
  var results: [Obj]?
  @State var height: CGFloat = 300
  func body(content: Content) -> some View {
    content.overlayPreferenceValue(MenuBounds.self) { anchor in
      if m.menuSeq > 0, let anchor,
        let item = (results ?? m.timeline).first(where: {
          $0.seq == m.menuSeq && !$0.b("deleted") && $0.s("room") == m.room
        })
      {
        GeometryReader { g in
          let rect = g[anchor]
          let own = item.s("uid") == m.me && !m.saved
          let x = own ? rect.minX - 145 : rect.maxX + 145
          let y = max(height / 2 + 9, min(g.size.height - height / 2 - 9, rect.midY))
          Color.black.opacity(0.055).contentShape(Rectangle()).onTapGesture { m.menuSeq = 0 }
          MessageMenu(item: item, availableHeight: g.size.height - 18).id(item.seq)
            .background {
              GeometryReader { inner in
                Color.clear.onChange(of: inner.size.height, initial: true) { _, h in height = h }
              }
            }
            .padding(.vertical, 9)
            .position(x: max(140, min(g.size.width - 140, x)), y: y)
        }
      }
    }
  }
}
struct ReactionChips: View {
  @EnvironmentObject var m: Model
  let item: Obj
  var body: some View {
    let map = item.obj("reactions")
    let counts = Dictionary(grouping: map.keys, by: { map.s($0) })
    if !counts.isEmpty {
      ViewThatFits(in: .horizontal) {
        items(counts)
        ScrollView(.horizontal, showsIndicators: false) { items(counts) }
      }
    }
  }
  func items(_ values: [String: [String]]) -> some View {
    HStack(spacing: 4) {
      ForEach(values.keys.sorted(), id: \.self) { symbol in
        let people = values[symbol] ?? []
        let own = people.contains(m.me)
        Button {
          m.action("react", ["room": m.room, "seq": item.seq, "emoji": symbol])
        } label: {
          HStack(spacing: 4) {
            Text(symbol).font(.system(size: 14))
            Text(String(people.count)).font(.system(size: 12, weight: .semibold)).foregroundStyle(
              own ? m.accent : Color.text)
          }.padding(.horizontal, 8).frame(height: 25).background(
            own ? m.accent.opacity(0.14) : .surface, in: Capsule()
          )
          .overlay { Capsule().strokeBorder(own ? m.accent.opacity(0.35) : Color.divider) }
        }.help(people.map { m.user($0).s("name") }.sorted().joined(separator: ", "))
      }
    }.fixedSize()
  }
}
