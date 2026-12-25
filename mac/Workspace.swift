import SwiftUI
import UniformTypeIdentifiers
import UserNotifications

func tintFor(_ uid: String) -> Color {
  let colors = ["66CAFF", "FF8985", "80E19E", "E8B771", "C49DFF", "F893C5"]
  let light = ["156CAB", "AE3743", "19794D", "885610", "7241B3", "AF3572"]
  let index = uid.utf16.reduce(0) { ($0 + Int($1)) % colors.count }
  return Color.themed(colors[index], light[index])
}
func clockText(_ item: Obj) -> String {
  let f = ISO8601DateFormatter()
  f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  guard let t = f.date(from: item.s("time")) ?? ISO8601DateFormatter().date(from: item.s("time"))
  else { return "" }
  let d = DateFormatter()
  d.dateFormat = Calendar.current.isDateInToday(t) ? "HH:mm" : "dd.MM"
  return d.string(from: t)
}
struct Avatar: View {
  @EnvironmentObject var m: Model
  var uid: String
  var size: CGFloat = 46
  var body: some View {
    let u = m.user(uid)
    Group {
      if let s = u.s("avatar").components(separatedBy: ",").last, let d = Data(base64Encoded: s),
        let i = NSImage(data: d)
      {
        Image(nsImage: i).resizable().scaledToFill()
      } else {
        ZStack {
          let color = tintFor(u.s("nick"))
          LinearGradient(
            colors: [color.opacity(0.85), color], startPoint: .topLeading, endPoint: .bottomTrailing
          )
          Text(
            u.s("name").split(separator: " ").prefix(size > 32 ? 2 : 1).map { String($0.prefix(1)) }
              .joined().uppercased()
          ).font(
            .system(size: size * 0.35, weight: .semibold)
          ).foregroundStyle(Color.onAccent)
        }
      }
    }.frame(width: size, height: size).clipShape(Circle())
  }
}
struct GroupAvatar: View {
  @EnvironmentObject var m: Model
  var room: Obj
  var size: CGFloat = 50
  var body: some View {
    let ids = room.list("people").map { $0.s("uid") }.filter { $0 != m.me }
    ZStack {
      if room.s("kind") == "group" && !ids.isEmpty {
        ForEach(Array((ids + [m.me]).prefix(3).enumerated()), id: \.offset) { i, u in
          Avatar(uid: u, size: size * 0.64).overlay(Circle().stroke(Color.sidebar, lineWidth: 2))
            .offset(
              x: i == 0 ? -size * 0.2 : i == 1 ? size * 0.2 : 0,
              y: i == 2 ? -size * 0.19 : size * 0.15)
        }
      } else {
        Avatar(uid: ids.first ?? m.me, size: size).overlay(alignment: .bottomTrailing) {
          if room.s("kind") == "direct" && m.other(room).b("online") { OnlineDot() }
        }
      }
    }.frame(width: size, height: size)
  }
}
struct Workspace: View {
  @EnvironmentObject var m: Model
  @State var width: CGFloat = 320
  @State var dragStart: CGFloat?
  var body: some View {
    VStack(spacing: 0) {
      if m.status != "В сети" {
        HStack {
          Text(m.status)
          Button("Повторить") { m.connect() }.foregroundStyle(m.accent)
        }.padding(8)
      }
      if let q = m.state.list("tickets").first {
        if q.b("assisted") {
          ReturnAccess(ticket: q).id(q.id)
        } else {
        HStack {
          Label(
            q.s("device") + " · " + q.s("name") + " @" + q.s("nick"),
            systemImage: "person.badge.plus")
          Text(q.s("code")).font(.system(size: 19, weight: .bold, design: .monospaced)).padding(
            .horizontal, 12)
          Button("Принять") { m.action("approve", ["id": q.id]) }.foregroundStyle(m.accent)
          Button("Отказать") { m.action("deny", ["id": q.id]) }.foregroundStyle(Color.danger)
        }.padding(12).frame(maxWidth: .infinity).background(Color.surface)
        }
      }
      GeometryReader { geo in
        HStack(spacing: 0) {
          Sidebar().frame(width: min(width, max(280, geo.size.width - 435))).background(
            Color.sidebar
          ).overlay(alignment: .trailing) {
            Rectangle().fill(Color.clear).frame(width: 6).contentShape(Rectangle()).onHover {
              if $0 { NSCursor.resizeLeftRight.push() } else { NSCursor.pop() }
            }
            .gesture(
              DragGesture(minimumDistance: 1, coordinateSpace: .global).onChanged { v in
                if dragStart == nil { dragStart = width }
                width = max(280, min(400, (dragStart ?? width) + v.translation.width))
              }.onEnded { _ in dragStart = nil })
          }
          Group {
            if m.tab == 2 {
              FolderEditor().id(m.panel)
            } else if m.tab == 3 {
              Preferences().id(m.panel)
            } else if !m.room.isEmpty {
              // Re-entering a chat after a discussion needs a fresh scroll coordinator.
              Dialog().id(m.discussion.session)
            } else {
              VStack(spacing: 15) {
                Logo(width: 148).padding(.bottom, 8)
                Text(m.space).font(.system(size: 24, weight: .bold))
                Text("В сети · \(m.online)").foregroundStyle(Color.muted).padding(.bottom, 10)
                Big("Написать лично") { m.modal = "new" }
                Big("Создать группу", true) { m.modal = "group" }
                Button {
                  m.modal = "invite"
                } label: {
                  Label("Пригласить в пространство", systemImage: "qrcode")
                }.foregroundStyle(m.accent).padding(.top, 6)
                Button("Сочетания клавиш   ⌘/") { m.modal = "keys" }.foregroundStyle(Color.muted)
                  .font(.system(size: 12))
              }.frame(width: 264)
            }
          }.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
      }
    }
  }
}
struct Sidebar: View {
  @EnvironmentObject var m: Model
  @FocusState var focused: Bool
  let tabs = ["Чаты", "Избранное", "Папки", "Настройки"],
    symbols = ["bubble.left", "bookmark", "folder", "gearshape"]
  var body: some View {
    VStack(spacing: 0) {
      HStack {
        Logo()
        Text("·").foregroundStyle(Color.muted)
        Text(m.space).lineLimit(1).font(.system(size: 13, weight: .medium)).foregroundStyle(
          Color.muted)
        Spacer()
        Icon("square.and.pencil", "Новый чат  ⌘N") { m.modal = "new" }.foregroundStyle(
          Color.onAccent
        )
        .background(m.accent, in: RoundedRectangle(cornerRadius: 11))
      }.padding(.horizontal, 17).frame(height: 62)
      if m.tab == 0 { chats } else { controls.padding(.horizontal, 15) }
      Spacer(minLength: 0)
      HStack(spacing: 0) {
        ForEach(0..<4, id: \.self) { i in
          Button {
            m.navigate(i)
          } label: {
            VStack(spacing: 6) {
              Image(systemName: symbols[i]).symbolVariant(i == m.tab ? .fill : .none).font(
                .system(size: 19))
              Text(tabs[i]).font(.system(size: 11, weight: i == m.tab ? .semibold : .regular))
                .lineLimit(1).minimumScaleFactor(0.85)
            }
            .frame(maxWidth: .infinity).frame(height: 62).foregroundColor(
              m.tab == i ? m.accent : .muted
            ).contentShape(Rectangle())
          }
        }
      }.overlay(alignment: .top) { Color.divider.frame(height: 1) }
    }
  }
  var chats: some View {
    VStack(spacing: 6) {
      HStack {
        Image(systemName: "magnifyingglass").foregroundStyle(Color.muted)
        TextField("Чаты, люди, сообщения", text: $m.search).focused($focused).textFieldStyle(.plain)
          .onChange(of: focused) { _, value in m.finding = value }
          .onSubmit {
            if !m.search.isEmpty, let person = m.people(m.search).first {
              m.startChat([person.id])
            } else if let chat = m.visible.first {
              m.openChat(chat.id)
            }
          }
        if !m.search.isEmpty {
          Button {
            m.search = ""
          } label: {
            Image(systemName: "xmark.circle.fill").foregroundStyle(Color.muted)
          }
        } else if !focused {
          Text("⌘K").font(.caption).foregroundStyle(Color.muted)
        }
      }.padding(.horizontal, 11).frame(height: 35).background(
        Color.surface, in: RoundedRectangle(cornerRadius: 11)
      )
      .overlay {
        RoundedRectangle(cornerRadius: 11).strokeBorder(focused ? m.accent.opacity(0.62) : .clear)
      }.padding(.horizontal, 14)
      .onChange(of: m.focusSearch, initial: true) { _, v in
        if v {
          focused = true
          m.focusSearch = false
        }
      }
      if m.search.isEmpty {
        HStack(spacing: 2) {
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
              ForEach(m.folders, id: \.id) { f in
                Button(f.s("title")) {
                  withAnimation(.easeOut(duration: 0.16)) {
                    m.folder = f.id
                    m.archived = false
                  }
                }.font(.system(size: 12, weight: .medium)).padding(.horizontal, 10).frame(
                  height: 26
                )
                .foregroundStyle(m.folder == f.id ? Color.onAccent : .text).background(
                  m.folder == f.id ? m.accent : .surface, in: Capsule())
              }
            }
          }
          Icon("folder", "Папки") { m.navigate(2) }
        }.padding(.leading, 16).padding(.trailing, 10).frame(height: 40)
      }
      let chats = m.visible
      let people = m.search.isEmpty ? [] : m.people(m.search)
      ScrollView {
        LazyVStack(spacing: 2) {
          if !people.isEmpty {
            section("Люди")
            ForEach(people, id: \.id) { person in UserButton(user: person) }
          }
          if !m.search.isEmpty && !chats.isEmpty { section("Чаты") }
          ForEach(chats, id: \.id) { r in ChatRow(r: r) }
          if chats.isEmpty && people.isEmpty {
            Text(m.search.isEmpty ? "Здесь пока нет чатов" : "Ничего не найдено").foregroundStyle(
              Color.muted
            ).padding(16)
            if m.search.isEmpty {
              Button("Написать лично") { m.modal = "new" }.foregroundStyle(m.accent)
              Button("Создать группу") { m.modal = "group" }.padding(8).foregroundStyle(m.accent)
            }
          }
          if m.search.isEmpty && m.rooms.contains(where: { $0.b("archive") }) {
            Button(m.archived ? "К чатам" : "Архив") { m.archived.toggle() }.padding()
              .foregroundStyle(m.accent)
          }
        }.padding(.horizontal, 8)
      }
    }
  }
  func section(_ name: String) -> some View {
    Text(name).font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.muted)
      .frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 10).padding(.top, 10)
      .padding(.bottom, 3)
  }
  @ViewBuilder var controls: some View {
    ScrollView {
      VStack(spacing: 2) {
        Text(tabs[m.tab] + (m.tab == 2 ? " чатов" : "")).heading().line()
        if m.tab == 3 {
          Button {
            m.panel = "0"
          } label: {
            HStack(spacing: 14) {
              Avatar(uid: m.me, size: 58)
              VStack(alignment: .leading) {
                Text(m.user(m.me).s("name")).bold()
                Text("@" + m.user(m.me).s("nick")).foregroundStyle(Color.muted)
              }
              Spacer()
              Image(systemName: "chevron.right")
            }.line()
          }
          ForEach(0..<sections.count, id: \.self) { i in
            SideItem(title: sections[i].0, symbol: sections[i].1, selected: m.panel == String(i)) {
              if i == 4 { m.navigate(2) } else { m.panel = String(i) }
            }
          }
        } else if m.tab == 2 {
          ForEach(m.folders, id: \.id) { f in
            Button {
              m.panel = f.id
            } label: {
              HStack(spacing: 14) {
                Image(systemName: "folder").foregroundStyle(Color(hex: f.s("color")))
                Text(f.s("title"))
                Spacer()
                Image(systemName: "line.3.horizontal").foregroundStyle(Color.muted)
              }.padding(.horizontal, 10).frame(height: 49).background(
                m.panel == f.id ? Color.selected : .clear, in: RoundedRectangle(cornerRadius: 12)
              ).contentShape(Rectangle())
            }.draggable(f.id).dropDestination(for: String.self) { items, _ in
              var list = m.folders
              guard let id = items.first, let a = list.firstIndex(where: { $0.id == id }),
                let b = list.firstIndex(where: { $0.id == f.id })
              else { return false }
              list.insert(list.remove(at: a), at: b)
              m.pref("folders", list)
              return true
            }
          }
          SideItem(title: "Создать папку", symbol: "plus.circle", selected: false) {
            m.panel = "new"
          }.foregroundStyle(m.accent)
        } else {
          ForEach([""] + m.collections, id: \.self) { k in
            SideItem(
              title: k.isEmpty ? "Все записи" : k, symbol: "square.3.layers.3d",
              selected: m.collection == k
            ) { m.collection = k }
          }
          SideItem(title: "Новая подборка", symbol: "plus", selected: false) {
            m.modal = "collection"
          }.foregroundStyle(m.accent)
        }
      }
    }
  }
}
struct SideItem: View {
  @EnvironmentObject var m: Model
  var title: String, symbol: String, selected: Bool, action: () -> Void
  var body: some View {
    Button(action: action) {
      HStack(spacing: 14) {
        Image(systemName: symbol).frame(width: 24).foregroundColor(selected ? m.accent : nil)
        Text(title)
        Spacer()
        Image(systemName: "chevron.right").font(.system(size: 13)).foregroundStyle(Color.muted)
      }.padding(.horizontal, 10).frame(height: 45).background(
        selected ? Color.selected : .clear, in: RoundedRectangle(cornerRadius: 11)
      ).contentShape(Rectangle())
    }
  }
}
struct ChatRow: View {
  @EnvironmentObject var m: Model
  var r: Obj
  @State private var hover = false
  var body: some View {
    let last = m.messages.last { $0.s("room") == r.id && !$0.b("deleted") } ?? [:]
    let draft = m.drafts[r.id] ?? ""
    let group = r.s("kind") == "group"
    let selected = m.room == r.id
    let compact = m.prefs.b("compact")
    Button {
      if m.search.isEmpty { m.show(r.id) } else { m.openChat(r.id) }
    } label: {
      HStack(spacing: 11) {
        GroupAvatar(room: r, size: compact ? 38 : 46)
        VStack(alignment: .leading, spacing: 5) {
          HStack(spacing: 4) {
            Text(m.title(r)).font(.system(size: 15, weight: .semibold))
            if r.b("mute") {
              Image(systemName: "bell.slash.fill").font(.system(size: 10)).foregroundStyle(
                Color.muted)
            }
            Spacer(minLength: 2)
            if r.b("archive") {
              Image(systemName: "archivebox").font(.caption).foregroundStyle(Color.muted)
            }
            Text(clockText(last)).font(.system(size: 11)).foregroundStyle(Color.muted).fixedSize()
          }
          HStack(spacing: 4) {
            if !draft.isEmpty && !selected {
              Text("Черновик").foregroundStyle(Color.danger)
              Text(draft).foregroundStyle(Color.muted)
            } else {
              if last.s("uid") == m.me {
                Image(systemName: "arrow.turn.up.left").font(.caption2).foregroundStyle(Color.muted)
              }
              if !last.s("file").isEmpty {
                Image(systemName: "paperclip").font(.caption).foregroundStyle(m.accent)
              }
              if last["options"] != nil {
                Image(systemName: "chart.bar.fill").font(.caption).foregroundStyle(m.accent)
              }
              if last["tasks"] != nil {
                Image(systemName: "checklist").font(.caption).foregroundStyle(m.accent)
                  .accessibilityLabel("Список дел")
              }
              if last.i("thread") > 0 {
                Image(systemName: "bubble.left.and.bubble.right").font(.caption).foregroundStyle(m.accent)
                  .accessibilityLabel("Комментарий")
              }
              let prefix =
                group && !last.isEmpty && last.s("uid") != m.me
                ? String(m.user(last.s("uid")).s("name").split(separator: " ").first ?? "") + " · "
                : ""
              Text(last.isEmpty ? "Нет сообщений" : prefix + last.preview).foregroundStyle(
                selected ? Color.text.opacity(0.85) : .muted)
            }
            Spacer(minLength: 2)
            if r.i("mentions") > 0 {
              Image(systemName: "at.circle.fill").font(.system(size: 18)).foregroundStyle(m.accent)
                .accessibilityLabel("Вас упомянули").help("Упоминаний · " + String(r.i("mentions")))
            }
            if r.i("unread") > 0 {
              Text(String(r.i("unread"))).font(.system(size: 11, weight: .bold)).padding(
                .horizontal, 6
              )
              .frame(minWidth: 18, minHeight: 18).background(
                r.b("mute") ? Color.muted : m.accent, in: Capsule()
              ).foregroundStyle(Color.onAccent).fixedSize()
            }
          }.font(.system(size: 13))
        }.lineLimit(1).frame(height: compact ? 52 : 62)
      }.padding(.horizontal, 10).background(
        selected ? Color.selected : hover ? Color.surface : .clear,
        in: RoundedRectangle(cornerRadius: 12)
      ).contentShape(Rectangle())
    }.onHover { hover = $0 }.contextMenu { ChatActions(r: r) }
  }
}
struct ChatActions: View {
  @EnvironmentObject var m: Model
  let r: Obj
  var body: some View {
    Button(r.b("mute") ? "Включить звук" : "Без звука") {
      m.action("mute", ["room": r.id, "value": !r.b("mute")])
    }
    Button(r.b("archive") ? "Вернуть в чаты" : "В архив") {
      m.action("archive", ["room": r.id, "value": !r.b("archive")])
    }
    Button(r.s("kind") == "group" ? "Участники и вложения" : "Профиль и вложения") {
      m.show(r.id)
      m.modal = "info"
    }
    Divider()
    Button("Оформление чата…") {
      if m.room != r.id { m.show(r.id) }
      m.modal = "style"
    }
    Button("Новая группа…") { m.modal = "group" }
    Button("Пригласить в пространство") { m.modal = "invite" }
    Button("Сочетания клавиш") { m.modal = "keys" }
  }
}
let sections = [
  ("Мой профиль", "person"), ("Уведомления", "bell"), ("Конфиденциальность", "shield"),
  ("Оформление", "paintbrush"), ("Папки чатов", "folder"), ("Устройства", "laptopcomputer"),
  ("Данные и память", "internaldrive"), ("Локальная сеть", "wifi"), ("О приложении", "info.circle"),
]
