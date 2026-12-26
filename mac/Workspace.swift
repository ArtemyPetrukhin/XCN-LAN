import SwiftUI
import UniformTypeIdentifiers
import UserNotifications

func tintFor(_ uid: String) -> Color {
  let colors = ["66CAFF", "FF8985", "80E19E", "E8B771", "C49DFF", "F893C5"]
  let light = ["156CAB", "AE3743", "19794D", "885610", "7241B3", "AF3572"]
  let index = uid.utf16.reduce(0) { ($0 + Int($1)) % colors.count }
  return Color.themed(colors[index], light[index])
}
struct Avatar: View {
  @EnvironmentObject var m: Model
  var uid: String
  var size: CGFloat = 46
  var body: some View {
    let u = m.user(uid)
    Group {
      if let i = m.profileImage(u) {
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
      if room.s("kind") == "group" && !room.s("tone").isEmpty {
        GroupBadge(room: room, size: size)
      } else if room.s("kind") == "group" && !ids.isEmpty {
        ForEach(Array((ids + [m.me]).prefix(3).enumerated()), id: \.offset) { i, u in
          Avatar(uid: u, size: size * 0.64).overlay(Circle().stroke(Color.sidebar, lineWidth: 2))
            .offset(
              x: i == 0 ? -size * 0.2 : i == 1 ? size * 0.2 : 0,
              y: i == 2 ? -size * 0.19 : size * 0.15)
        }
      } else {
        Avatar(uid: ids.first ?? m.me, size: size).overlay(alignment: .bottomTrailing) {
          if room.s("kind") == "direct" && m.isOnline(m.other(room)) { OnlineDot() }
        }
      }
    }.frame(width: size, height: size)
  }
}
private struct ConnectionBar: View {
  @EnvironmentObject var m: Model
  var body: some View {
    let pending = m.queue.filter { $0.s("error").isEmpty }.count
    let connecting = m.status == "Подключаемся…"
    HStack(spacing: 12) {
      Image(systemName: connecting ? "arrow.triangle.2.circlepath" : "wifi.slash")
        .foregroundStyle(Color.muted)
        .help(m.connectionDetail)
      Text(m.status).font(.system(size: 13, weight: .semibold))
      if pending > 0 {
        Text("В очереди \(pending)").foregroundStyle(Color.muted)
      }
      if let next = m.retryAt {
        TimelineView(.periodic(from: .now, by: 0.5)) { time in
          let seconds = max(1, Int(ceil(next.timeIntervalSince(time.date))))
          Text("Повтор через \(seconds) с").monospacedDigit().foregroundStyle(Color.muted)
        }
      }
      Button("Повторить") { m.connect() }
        .foregroundStyle(m.accent).fontWeight(.semibold).disabled(connecting)
    }.font(.system(size: 13)).frame(maxWidth: .infinity, minHeight: 42)
      .background(Color.sidebar).overlay(alignment: .bottom) { Color.divider.frame(height: 1) }
  }
}
struct Workspace: View {
  @EnvironmentObject var m: Model
  @State var width: CGFloat = 320
  @State var dragStart: CGFloat?
  var body: some View {
    VStack(spacing: 0) {
      if m.status != "В сети" { ConnectionBar() }
      PlaybackBar()
      if let q = m.state.list("tickets").first {
        if q.b("assisted") {
          ReturnAccess(ticket: q).id(q.id)
        } else if m.pendingLink?.id == q.id {
          HStack(spacing: 16) {
            Label("Запрос на вход в ваш профиль", systemImage: "laptopcomputer.and.iphone")
            Button("Сверить код") { m.modal = "inviteDevice" }
              .foregroundStyle(m.accent).disabled(!m.connected)
          }.padding(12).frame(maxWidth: .infinity).background(Color.surface)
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
                Text(m.connected ? "В сети · \(m.online)" : m.status).foregroundStyle(Color.muted).padding(.bottom, 10)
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
  @StateObject private var global = GlobalSearch()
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
        AgendaButton()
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
    let query = global.query(m)
    let chats = query.chats ? m.visible : []
    let people = m.search.isEmpty || !query.people ? [] : m.people(m.search)
    let matches = global.request == query ? global.hits : []
    let showMessages = query.active && (!matches.isEmpty || query.scope == .messages || global.loading
      || !global.failure.isEmpty || global.newer || chats.isEmpty && people.isEmpty)
    return VStack(spacing: 6) {
      HStack {
        Image(systemName: "magnifyingglass").foregroundStyle(Color.muted)
        TextField("Чаты, люди, сообщения", text: $m.search).focused($focused).textFieldStyle(.plain)
          .onChange(of: focused, initial: true) { _, value in m.finding = value }
          .onSubmit { global.submit(m) }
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
      .task(id: m.focusSearch) {
        guard m.focusSearch else { return }
        // When switching away from Saved the search field is being mounted.
        // Let AppKit install its field editor before handing it the shortcut.
        await Task.yield()
        guard !Task.isCancelled, m.focusSearch, m.tab == 0 else { return }
        if focused { m.finding = true }
        focused = true
        m.focusSearch = false
      }
      if m.search.isEmpty {
        HStack(spacing: 2) {
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
              ForEach(m.chatTabs, id: \.id) { f in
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
      } else if !query.term.isEmpty {
        GlobalScopes(find: global)
      }
      ScrollViewReader { proxy in
        ScrollView {
          LazyVStack(spacing: 2, pinnedViews: [.sectionHeaders]) {
            Color.clear.frame(height: 0).id("result-start")
            if !people.isEmpty {
              section("Люди")
              ForEach(people, id: \.id) { person in UserButton(user: person) }
            }
            if !m.search.isEmpty && !chats.isEmpty { section("Чаты") }
            ForEach(chats, id: \.id) { r in ChatRow(r: r) }
            if showMessages {
              Section {
                if matches.isEmpty { GlobalStatus(find: global) }
                ForEach(matches, id: \.seq) { hit in
                  GlobalHitRow(find: global, hit: hit).id("hit-\(hit.seq)")
                }
                if !matches.isEmpty { Color.clear.frame(height: 10).id("result-end") }
              } header: { GlobalResultsTitle(find: global) }
            } else if chats.isEmpty && people.isEmpty {
              Text(m.search.isEmpty ? "Здесь пока нет чатов" : "Ничего не найдено").foregroundStyle(
                Color.muted
              ).padding(16)
              if m.search.isEmpty {
                Button("Написать лично") { m.modal = "new" }.foregroundStyle(m.accent)
                Button("Создать группу") { m.modal = "group" }.padding(8).foregroundStyle(m.accent)
              }
            }
            if m.search.isEmpty && m.rooms.contains(where: { $0.b("archive") }) {
              Button(m.archived ? "К чатам" : "Архив") {
                if m.folder == laterTabID { m.folder = "all" }
                m.archived.toggle()
              }.padding()
                .foregroundStyle(m.accent)
            }
          }.padding(.horizontal, 8)
        }
        .onChange(of: m.pinScrollRequest) { _, _ in
          if query.term.isEmpty { proxy.scrollTo("result-start", anchor: .top) }
        }
        .onChange(of: query) { _, _ in
          if !query.term.isEmpty { proxy.scrollTo("result-start", anchor: .top) }
        }
        .task(id: global.selected) {
          let selected = global.selected
          guard selected > 0 else { return }
          try? await Task.sleep(for: .milliseconds(75))
          guard !Task.isCancelled, global.selected == selected else { return }
          // LazyVStack estimates row heights on a new page. Scroll to the
          // bottom marker after layout so the last snippet is fully visible.
          if selected == global.hits.last?.seq {
            proxy.scrollTo("result-end", anchor: .bottom)
            try? await Task.sleep(for: .milliseconds(90))
            guard !Task.isCancelled, global.selected == selected else { return }
            proxy.scrollTo("result-end", anchor: .bottom)
          } else {
            proxy.scrollTo("hit-\(selected)", anchor: .center)
          }
        }
      }
    }
    .onAppear { m.globalSearch = global }
    .onDisappear {
      if m.globalSearch === global { m.globalSearch = nil }
      focused = false
      m.finding = false
      global.reset()
    }
    .onChange(of: query, initial: true) { _, _ in global.begin(m) }
    .onChange(of: m.rooms.map(\.id).sorted()) { _, _ in global.sync(m) }
    .onChange(of: m.state.i("cursor")) { _, _ in global.sync(m) }
    .onChange(of: m.jump?.first) { _, _ in
      if m.jump?.source == .global { focused = false }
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
            }.contextMenu {
              Button("Поднять выше") { m.shiftFolder(f.id, by: -1) }
                .disabled(m.movingFolder || m.folders.first?.id == f.id)
              Button("Опустить ниже") { m.shiftFolder(f.id, by: 1) }
                .disabled(m.movingFolder || m.folders.last?.id == f.id)
            }.draggable(f.id).dropDestination(for: String.self) { items, _ in
              guard let id = items.first else { return false }
              return m.moveFolder(id, to: f.id)
            }
          }
          SideItem(title: "Создать папку", symbol: "plus.circle", selected: false) {
            m.panel = "new"
          }.foregroundStyle(m.accent)
        } else {
          ForEach([""] + m.collections, id: \.self) { k in
            HStack(spacing: 3) {
              SideItem(
                title: k.isEmpty ? "Все записи" : k, symbol: "square.3.layers.3d",
                selected: m.collection == k, count: m.savedCount(k)
              ) { m.collection = k }
              if !k.isEmpty && m.collectionVersion != nil {
                Icon("pencil", "Изменить подборку «" + k + "»") { m.editCollection(k) }
                  .foregroundStyle(Color.muted)
              }
            }.contextMenu {
              if !k.isEmpty && m.collectionVersion != nil {
                Button("Изменить подборку…") { m.editCollection(k) }
              }
            }
          }
          SideItem(title: "Новая подборка", symbol: "plus", selected: false) {
            m.editCollection()
          }.foregroundStyle(m.accent)
        }
      }
    }
  }
}
struct SideItem: View {
  @EnvironmentObject var m: Model
  var title: String, symbol: String, selected: Bool
  var count: Int? = nil
  var action: () -> Void
  var body: some View {
    Button(action: action) {
      HStack(spacing: 14) {
        Image(systemName: symbol).frame(width: 24).foregroundColor(selected ? m.accent : nil)
        Text(title).lineLimit(1)
        Spacer(minLength: 2)
        if let count {
          Text(String(count)).font(.system(size: 13, weight: .medium)).monospacedDigit()
            .foregroundStyle(selected ? m.accent : Color.muted).fixedSize()
        } else {
          Image(systemName: "chevron.right").font(.system(size: 13)).foregroundStyle(Color.muted)
        }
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
    let last = m.lastPreview(in: r.id) ?? [:]
    let draft = m.drafts[r.id] ?? ""
    let group = r.s("kind") == "group"
    let selected = m.room == r.id
    let compact = m.prefs.b("compact")
    Button {
      if m.search.isEmpty && m.folder == laterTabID { m.openLater(r) }
      else if m.search.isEmpty { m.show(r.id) } else { m.openChat(r.id) }
    } label: {
      HStack(spacing: 11) {
        GroupAvatar(room: r, size: compact ? 38 : 46)
        VStack(alignment: .leading, spacing: 5) {
          HStack(spacing: 4) {
            Text(m.title(r)).font(.system(size: 15, weight: .semibold))
            if r["later"] != nil {
              Image(systemName: "flag.fill").font(.system(size: 11)).foregroundStyle(m.accent)
                .fixedSize().accessibilityLabel("Вернуться позже").help(m.laterPreview(r))
            }
            if r.i("pinRank") > 0 {
              Image(systemName: "pin.fill").font(.system(size: 11))
                .rotationEffect(.degrees(30)).fixedSize()
                .foregroundStyle(selected ? m.accent : Color.muted)
                .accessibilityLabel("Закреплённый чат").help("Закреплённый чат")
            }
            if r.b("mute") {
              let mode = AlertMode(room: r)
              Image(systemName: mode.symbol).font(.system(size: 11)).foregroundStyle(Color.muted)
                .help("Уведомления · " + mode.title)
            }
            Spacer(minLength: 2)
            if r.b("archive") {
              Image(systemName: "archivebox").font(.caption).foregroundStyle(Color.muted)
            }
            if m.queue.contains(where: { $0.s("room") == r.id && !$0.s("error").isEmpty }) {
              Image(systemName: "exclamationmark.circle").foregroundStyle(Color.danger)
                .accessibilityLabel("Есть неотправленные сообщения")
                .help("Неотправленные сообщения · Настройки → Данные и память")
            }
            Text(clockText(last, short: true)).font(.system(size: 11)).foregroundStyle(Color.muted).fixedSize()
          }
          HStack(spacing: 4) {
            if m.folder == laterTabID && m.search.isEmpty && r["later"] != nil {
              Text(m.laterPreview(r)).foregroundStyle(Color.muted)
            } else if let attachment = m.transferSummary(room: r.id) {
              AttachmentSummary(item: attachment)
            } else if !draft.isEmpty && !selected {
              Text("Черновик").foregroundStyle(Color.danger)
              Text(String(draft.prefix(240))).foregroundStyle(Color.muted)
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
              let summary = m.referenceIn(last) == nil ? String(last.preview.prefix(240)) : "Ссылка на сообщение"
              Text(last.isEmpty ? "Нет сообщений" : prefix + summary).foregroundStyle(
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
    RoomAlertMenu(room: r)
    RoomPinActions(room: r)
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
