import AVFoundation
import SwiftUI

private func dayTitle(_ item: Obj) -> String {
  let f = ISO8601DateFormatter()
  f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  guard let t = f.date(from: item.s("time")) ?? ISO8601DateFormatter().date(from: item.s("time"))
  else { return "" }
  if Calendar.current.isDateInToday(t) { return "Сегодня" }
  if Calendar.current.isDateInYesterday(t) { return "Вчера" }
  let fmt = DateFormatter()
  fmt.locale = Locale(identifier: "ru_RU")
  fmt.dateFormat = "d MMMM yyyy"
  return fmt.string(from: t)
}
struct BottomKey: PreferenceKey {
  static var defaultValue: CGFloat = 0
  static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}
struct Dialog: View {
  @EnvironmentObject var m: Model
  @State var filter = 0
  @State var query = ""
  @FocusState var searchFocus: Bool
  @State var results: [Obj]?
  @State var complete = false
  @State var near = true
  @State var marker = 0
  var r: Obj { m.current }
  var list: [Obj] {
    if m.inDiscussion { return m.discussion.comments }
    let history: [Obj]
    if let results {
      let current = Dictionary(uniqueKeysWithValues: m.messages.map { ($0.seq, $0) })
      history = results.map { current[$0.seq] ?? $0 }.filter { !$0.b("deleted") }
    } else {
      history = m.history(m.room)
    }
    if !m.saved { return history }
    return history.filter { x in
      if !m.collection.isEmpty && x.s("collection") != m.collection { return false }
      let media = ["image", "video", "audio"].contains(where: { x.s("mime").hasPrefix($0) })
      switch filter {
      case 1: return media
      case 2: return !media && !x.s("file").isEmpty
      case 3: return x.s("text").contains("http")
      default: return true
      }
    }.sorted { a, b in a.b("pin") != b.b("pin") ? a.b("pin") : a.seq > b.seq }
  }
  var last: Int { m.timeline.last?.seq ?? 0 }
  var body: some View {
    VStack(spacing: 0) {
      if m.inDiscussion { DiscussionHeader() } else { header }
      if !m.inDiscussion && !m.saved && query.isEmpty && r.i("unread") > 0 {
        UnreadDiscussion()
      }
      if !m.inDiscussion && (m.searchThread || m.saved) {
        HStack {
          Image(systemName: "magnifyingglass")
          TextField(m.saved ? "Поиск в избранном" : "Поиск в чате", text: $query).textFieldStyle(
            .plain
          ).focused($searchFocus)
            .onChange(of: m.searchThread, initial: true) { _, v in if v { searchFocus = true } }
          Icon("xmark", "Очистить") {
            query = ""
            m.searchThread = false
            m.composerFocus += 1
          }
        }
        .padding(.horizontal, 14).frame(height: 40).background(
          Color.surface, in: RoundedRectangle(cornerRadius: 12)
        ).padding(.horizontal, 20).padding(.top, 10)
        .task(id: query) {
          if query.isEmpty {
            results = nil
            return
          }
          do {
            try await Task.sleep(for: .milliseconds(220))
            let d = try await m.api("search", ["room": m.room, "query": query])
            if !Task.isCancelled { results = Array(d.list("messages").reversed()) }
          } catch {}
        }
      }
      if m.saved {
        HStack {
          ForEach(0..<4, id: \.self) { i in
            Button(["Все", "Медиа", "Файлы", "Ссылки"][i]) { filter = i }.padding(.horizontal, 14)
              .padding(.vertical, 7).background(
                filter == i ? m.accent : Color.surface, in: Capsule()
              ).foregroundStyle(filter == i ? Color.onAccent : .text)
          }
          Spacer()
        }.padding(.horizontal, 20).padding(.top, 12)
      }
      thread
        .modifier(ChatMotion(fx: m.activeDesign.motionFX, enabled: m.modal.isEmpty))
        .background(ChatBackdrop(design: m.activeDesign))
      if m.together && !m.inDiscussion { Together() }
      if !m.readOnly { Composer() }
    }.modifier(MessageActionsOverlay(results: m.inDiscussion ? nil : results))
      .onChange(of: m.searchThread) { _, v in
        if !v {
          query = ""
          results = nil
        }
      }
      .dropDestination(for: URL.self) { items, _ in
        if !m.readOnly, let f = items.first, f.isFileURL {
          m.upload(f)
          return true
        }
        return false
      }
      .onAppear { marker = r.i("seen") }
      .onReceive(
        NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)
      ) { _ in if near && query.isEmpty { m.read(last) } }
  }
  var header: some View {
    HStack(spacing: 10) {
      if m.saved {
        Image(systemName: "bookmark").font(.title)
        Text("Избранное").font(.system(size: 19, weight: .bold))
        Spacer()
      } else {
        Button {
          m.modal = "info"
        } label: {
          HStack(spacing: 14) {
            GroupAvatar(room: r, size: 39)
            VStack(alignment: .leading, spacing: 3) {
              Text(m.title(r)).font(.system(size: 17, weight: .semibold))
              Text(
                m.typing.isEmpty
                  ? (r.s("kind") == "direct"
                    ? (m.other(r).b("online") ? "В сети" : "Не в сети")
                    : "Участников · \(r.list("people").count)") : m.typing
              ).font(.system(size: 12)).foregroundStyle(
                !m.typing.isEmpty || (r.s("kind") == "direct" && m.other(r).b("online"))
                  ? m.accent : Color.muted)
            }.lineLimit(1)
          }
        }
        Spacer()
        Icon("photo.on.rectangle", "Вложения") { m.modal = "gallery" }
        Icon("bookmark", "Избранное") { m.navigate(1) }
        Icon("magnifyingglass", "Найти в чате  ⌘F") {
          m.searchThread.toggle()
        }.foregroundStyle(m.accent)
        Menu {
          ChatActions(r: r)
        } label: {
          Image(systemName: "ellipsis").font(.title2).frame(width: 30, height: 34)
        }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().foregroundStyle(m.accent)
      }
    }.padding(.horizontal, 20).frame(height: 62).background(Color.sidebar.opacity(0.42)).overlay(
      alignment: .bottom
    ) {
      Color.divider.frame(height: 1)
    }
  }
  @ViewBuilder func older(_ proxy: ScrollViewProxy) -> some View {
    let history = m.messages.filter { $0.s("room") == m.room && !$0.b("contextOnly") }
    if m.inDiscussion {
      if m.discussion.loading {
        ProgressView().controlSize(.small).frame(maxWidth: .infinity).padding(.top, 10)
      } else if !m.discussion.failure.isEmpty {
        Button("Повторить загрузку") { m.fetchDiscussion(older: !m.discussion.comments.isEmpty) }
          .foregroundStyle(m.accent).frame(maxWidth: .infinity).help(m.discussion.failure)
      } else if m.discussion.more {
        Button("Предыдущие комментарии") { m.fetchDiscussion(older: true) }
          .foregroundStyle(m.accent).modifier(WallpaperLabel(enabled: m.activeDesign.illustrated))
          .frame(maxWidth: .infinity).padding(.top, 8)
      }
    } else if !complete && history.count >= 60 && query.isEmpty, let first = history.first {
      Button("Загрузить ещё") {
        let visible = m.history(m.room).first { !$0.b("contextOnly") }?.seq
        m.action("history", ["room": m.room, "before": first.seq]) { d in
          complete = d.list("messages").filter { !$0.b("contextOnly") }.count < 60
          m.merge(d.list("messages"))
          if !m.saved, let visible {
            DispatchQueue.main.async { proxy.scrollTo(visible, anchor: .top) }
          }
        }
      }.foregroundStyle(m.accent)
        .modifier(WallpaperLabel(enabled: m.activeDesign.illustrated)).frame(maxWidth: .infinity)
    }
  }
  var thread: some View {
    let items = list
    let illustrated = m.activeDesign.illustrated
    return ScrollViewReader { proxy in
      VStack(spacing: 0) {
        if !m.saved, let pinned = items.last(where: { $0.b("pin") }) {
          Button {
            proxy.scrollTo(pinned.seq, anchor: .center)
          } label: {
            Label(pinned.preview, systemImage: "pin.fill").lineLimit(1).padding(8).frame(
              maxWidth: .infinity
            ).background(Color.surface)
          }
        }
        GeometryReader { g in
          ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
              if !m.saved { older(proxy) }
              ForEach(Array(items.enumerated()), id: \.element.seq) { i, msg in
                let previous = i == 0 ? Obj() : items[i - 1]
                let group =
                  !m.saved && previous.s("uid") == msg.s("uid")
                  && msg.s("time").prefix(10) == previous.s("time").prefix(10)
                // One stable layout child per seq, regardless of date or unread separators.
                VStack(alignment: .leading, spacing: 0) {
                  if !m.saved
                    && (i == 0 || msg.s("time").prefix(10) != previous.s("time").prefix(10))
                  {
                    Text(dayTitle(msg)).font(.system(size: 11, weight: .medium)).foregroundStyle(
                      Color.muted
                    )
                    .padding(.horizontal, 12).padding(.vertical, 5).background(
                      Color.sidebar.opacity(0.86), in: Capsule()
                    )
                    .frame(maxWidth: .infinity).padding(.top, 11)
                  }
                  if !m.saved && marker > 0 && msg.seq > marker && previous.seq <= marker
                    && msg.s("uid") != m.me
                  {
                    Text("Непрочитанные").font(.caption).foregroundStyle(m.accent)
                      .modifier(WallpaperLabel(enabled: illustrated))
                      .frame(maxWidth: .infinity).padding(.top, 12)
                  }
                  messageRow(msg, grouped: group)
                    .padding(.top, m.gap(group)).transition(.opacity)
                }.id(msg.seq)
              }
              if m.saved { older(proxy) }
              ForEach(
                m.queue.filter { $0.s("room") == m.room && $0.i("thread") == m.discussion.seq },
                id: \.selfKey
              ) { x in
                Button(x.preview + " · " + (x.s("error").isEmpty ? "В очереди" : "Повторить")) {
                  if let i = m.queue.firstIndex(where: { $0.s("cid") == x.s("cid") }) {
                    m.queue[i]["error"] = ""
                    m.flush()
                  }
                }.foregroundStyle(Color.muted).modifier(WallpaperLabel(enabled: illustrated))
                  .contextMenu {
                    Button("Убрать из очереди") {
                      m.queue.removeAll { $0.s("cid") == x.s("cid") }
                      m.persist()
                    }
                  }
              }
              Color.clear.frame(height: 12).id("end")
            }.padding(.horizontal, 18).background(
              GeometryReader { bounds in
                Color.clear.preference(
                  key: BottomKey.self, value: bounds.frame(in: .named("chat")).maxY)
              })
          }.defaultScrollAnchor(m.saved ? .top : .bottom).coordinateSpace(name: "chat")
            .onPreferenceChange(BottomKey.self) { v in
              near = m.saved || v <= g.size.height + 24
              if near && query.isEmpty && !m.discussion.loading && m.discussion.anchor == 0 {
                m.read(last)
              }
            }.overlay {
              if items.isEmpty && !m.discussion.loading && m.discussion.failure.isEmpty
                && !m.readOnly
                && !m.queue.contains(where: {
                  $0.s("room") == m.room && $0.i("thread") == m.discussion.seq
                })
              {
                VStack(spacing: 12) {
                  Image(
                    systemName: m.inDiscussion
                      ? "bubble.left.and.bubble.right" : m.saved ? "bookmark" : "bubble.left"
                  ).font(.largeTitle)
                  Text(
                    m.inDiscussion
                      ? "Напишите первый комментарий"
                      : query.isEmpty
                        ? (m.saved
                          ? "Сохраните сообщение или добавьте заметку" : "Начните разговор")
                        : "Ничего не найдено")
                  if !m.inDiscussion && !m.saved && query.isEmpty && m.current.s("kind") == "group"
                  {
                    Button("Пригласить") { m.modal = "invite" }.foregroundStyle(m.accent)
                  }
                }.foregroundStyle(Color.muted)
                  .padding(illustrated ? 18 : 0)
                  .background(
                    illustrated ? Color.sidebar.opacity(0.91) : .clear,
                    in: RoundedRectangle(cornerRadius: 18))
              }
            }.overlay(alignment: .bottomTrailing) {
              if !near {
                Icon("arrow.down", "К новым") { proxy.scrollTo("end", anchor: .bottom) }.background(
                  Color.selected, in: Circle()
                ).padding()
              }
            }
            .onChange(of: g.size.height) { _, _ in
              if near && !m.saved && query.isEmpty {
                DispatchQueue.main.async { proxy.scrollTo("end", anchor: .bottom) }
              }
            }
            .onChange(of: last, initial: true) { old, v in
              let own = items.last?.s("uid") == m.me
              let key = m.draftKey
              if (old == v || near || own) && query.isEmpty && !m.saved && m.discussion.target == 0
              {
                DispatchQueue.main.async {
                  guard key == m.draftKey, m.discussion.anchor == 0 else { return }
                  proxy.scrollTo("end", anchor: .bottom)
                  m.read(v)
                }
              }
            }
            .onChange(of: m.discussion.anchor, initial: true) { _, seq in
              guard seq > 0 else { return }
              DispatchQueue.main.async {
                guard m.discussion.anchor == seq else { return }
                proxy.scrollTo(seq, anchor: .center)
                m.discussion.anchor = 0
                if m.inDiscussion { m.read(seq) }
              }
            }
        }
      }
    }
  }
  @ViewBuilder private func messageRow(_ msg: Obj, grouped: Bool) -> some View {
    if !m.inDiscussion && msg.i("thread") > 0 {
      DiscussionSearchHit(item: msg)
    } else if msg.b("deleted") {
      HStack {
        Label("Сообщение удалено", systemImage: "lock").foregroundStyle(Color.muted)
        DiscussionLink(item: msg)
      }.font(.system(size: 13)).padding(9)
        .background(Color.sidebar, in: RoundedRectangle(cornerRadius: 13))
    } else {
      Bubble(item: msg, group: grouped)
    }
  }
}
extension Dictionary where Key == String, Value == Any { var selfKey: String { s("cid") } }
private let urlDetector = try? NSDataDetector(
  types: NSTextCheckingResult.CheckingType.link.rawValue)
func links(_ value: String) -> AttributedString {
  var result = AttributedString(value)
  if value.contains("http"), let detector = urlDetector {
    for found in detector.matches(in: value, range: NSRange(value.startIndex..., in: value)) {
      if let url = found.url, ["http", "https"].contains(url.scheme),
        let r = Range(found.range, in: value), let ar = Range(r, in: result)
      {
        result[ar].link = url
      }
    }
  }
  return result
}
struct Bubble: View {
  @EnvironmentObject var m: Model
  let item: Obj, group: Bool
  var mine: Bool { item.s("uid") == m.me && !m.saved }
  var author: String { m.saved && !item.s("author").isEmpty ? item.s("author") : item.s("uid") }
  var seen: Bool {
    m.current.list("people").contains { $0.s("uid") != m.me && $0.i("seen") >= item.seq }
  }
  var got: Bool {
    m.current.list("people").contains { $0.s("uid") != m.me && $0.i("got") >= item.seq }
  }
  var sharedDesign: Bool { item["design"] != nil }
  var poll: Bool { item["options"] != nil }
  var taskList: Bool { item["tasks"] != nil }
  var showAvatar: Bool { m.saved || m.current.s("kind") == "group" }
  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      if mine {
        Spacer(minLength: 8)
      } else if showAvatar && !group {
        Button {
          if author != m.me && !m.saved { m.startChat([author]) }
        } label: {
          Avatar(uid: author, size: 34)
        }
        .help(m.user(author).s("name"))
      } else if showAvatar {
        Color.clear.frame(width: 34, height: 1)
      }
      HStack(spacing: 0) {
        VStack(alignment: mine ? .trailing : .leading, spacing: 4) {
          if !mine && !group && showAvatar {
            HStack {
              Text(m.saved && author == m.me ? "Вы" : m.user(author).s("name")).font(
                .system(size: 13, weight: .semibold)
              )
              .foregroundStyle(m.saved ? Color.text : tintFor(m.user(author).s("nick")))
              if m.saved {
                Text(
                  item.s("source").isEmpty ? "· Заметка" : "· " + m.title(m.chat(item.s("source")))
                )
                .font(.system(size: 12)).foregroundStyle(Color.muted)
              }
            }.lineLimit(1).modifier(WallpaperLabel(enabled: !m.saved && m.activeDesign.illustrated))
          }
          content
            .anchorPreference(key: MenuBounds.self, value: .bounds) {
              m.menuSeq == item.seq ? $0 : nil
            }
            .accessibilityAction(named: "Действия") { m.menuSeq = item.seq }
            .simultaneousGesture(
              LongPressGesture(minimumDuration: 0.55, maximumDistance: 5).onEnded { _ in
                if let editor = NSApp.keyWindow?.firstResponder as? NSTextView,
                  editor.selectedRange().length > 0
                {
                  return
                }
                m.menuSeq = item.seq
              })
          ReactionChips(item: item).disabled(m.readOnly)
          if !m.saved && !m.inDiscussion && item.i("comments") > 0 {
            DiscussionLink(item: item)
          }
        }
      }.contentShape(Rectangle())
        .onHover { v in
          if v { m.hoveredSeq = item.seq } else if m.hoveredSeq == item.seq { m.hoveredSeq = 0 }
        }
        .onDisappear { if m.hoveredSeq == item.seq { m.hoveredSeq = 0 } }
        .frame(maxWidth: 660, alignment: mine ? .trailing : .leading)
      if !mine { Spacer(minLength: 0) }
    }.padding(m.saved ? 13 : 0).background(
      m.saved ? Color.sidebar : .clear, in: RoundedRectangle(cornerRadius: 15))
  }
  var content: some View {
    let sticker = Stickers.ids.contains(item.s("sticker"))
    let design = m.activeDesign
    let bubble =
      !sticker && !poll && !taskList && !sharedDesign && !m.saved && (mine || design.showIncoming)
    let solid = mine && design.solid && bubble
    let mentioned = !mine && (item["mentions"] as? [String] ?? []).contains(m.me)
    return VStack(alignment: .leading, spacing: 6) {
      if mentioned {
        Label("Вас упомянули", systemImage: "at")
          .font(.system(size: 11, weight: .semibold)).foregroundStyle(m.accent)
      }
      if !item.s("quote").isEmpty {
        VStack(alignment: .leading, spacing: 2) {
          Text(m.user(item.s("author")).s("name")).fontWeight(.semibold).foregroundStyle(
            solid ? Color.onAccent : m.accent)
          Text(item.s("quote")).lineLimit(2).opacity(0.8)
        }.font(.system(size: 12)).padding(.leading, 8).overlay(alignment: .leading) {
          (solid ? Color.onAccent : m.accent).frame(width: 2)
        }
      }
      if !item.s("file").isEmpty { FileCard(item: item) }
      if poll { PollCard(item: item) }
      if taskList { TaskListCard(item: item) }
      if sharedDesign { DesignCard(design: ChatDesign(settings: item.obj("design"))) }
      if sticker {
        PackTile(id: item.s("sticker"), side: Stickers.side(item.s("sticker"))) {
          m.openPack(for: item.s("sticker"))
        }
      }
      if item.b("rain") && m.baseStyle.b("rainEffect") {
        Button {
          m.rainSeq = item.seq
          m.modal = "rain"
        } label: {
          Label("Открыть с дождём", systemImage: "cloud.rain").font(
            .system(size: 12, weight: .semibold)
          ).foregroundStyle(solid ? Color.onAccent : m.accent)
        }
      }
      HStack(alignment: .lastTextBaseline, spacing: 10) {
        if !sticker && !poll && !taskList && !sharedDesign && !item.s("text").isEmpty {
          Text(m.messageText(item)).font(design.type(m.fontSize)).textSelection(.enabled)
            .environment(\.openURL, OpenURLAction { m.openMention($0, item: item) })
            .fixedSize(horizontal: false, vertical: true)
            .tint(solid ? Color.onAccent : m.accent)
        }
        HStack(spacing: 4) {
          if item.b("pin") { Image(systemName: "pin.fill") }
          if item.b("edited") { Text("изм.") }
          if design.time { Text(clockText(item)) }
          if mine {
            Image(systemName: got ? "checkmark.circle.fill" : "checkmark").foregroundStyle(
              solid ? Color.onAccent : seen ? design.color : Color.muted
            )
            .help(seen ? "Прочитано" : got ? "Доставлено" : "Отправлено")
          }
        }.font(.system(size: 11)).foregroundStyle(solid ? Color.onAccent.opacity(0.8) : Color.muted)
          .modifier(
            WallpaperLabel(
              enabled: design.illustrated && !bubble && !m.saved
                && (design.time || mine || item.b("pin") || item.b("edited")))
          )
          .fixedSize()
          .help(clockText(item))
      }.frame(
        maxWidth: taskList
          ? 354
          : poll
            ? 350 : sharedDesign ? 320 : sticker ? Stickers.side(item.s("sticker")) : nil,
        alignment: mine ? .trailing : .leading)
    }.foregroundStyle(solid ? Color.onAccent : Color.text)
      .padding(.horizontal, bubble ? 12 : 0).padding(.vertical, bubble ? 9 : 0)
      .modifier(ChatBubbleSurface(design: design, mine: mine, enabled: bubble))
      .padding(.leading, mentioned ? 9 : 0)
      .overlay(alignment: .leading) {
        if mentioned { Capsule().fill(m.accent).frame(width: 3) }
      }
  }
}
struct Composer: View {
  @EnvironmentObject var m: Model
  @State var recorder: AVAudioRecorder?
  @State var plus = false
  @State var emojis = false
  @State var symbolTab = 0
  @FocusState var focused: Bool
  var text: Binding<String> {
    let key = m.draftKey
    let editID = m.edit.seq
    return Binding(
      get: { editID > 0 ? m.editText : m.drafts[key] ?? "" },
      set: {
        guard key == m.draftKey, editID == m.edit.seq else { return }
        if editID > 0 {
          m.editText = $0
          return
        }
        m.drafts[key] = $0
        m.persist()
        if !$0.isEmpty { m.emit("typing") }
      })
  }
  var body: some View {
    VStack(spacing: 8) {
      if m.edit.seq > 0 || m.reply.seq > 0 {
        HStack {
          Image(systemName: m.edit.seq > 0 ? "pencil" : "arrowshape.turn.up.left").foregroundStyle(
            m.accent)
          VStack(alignment: .leading, spacing: 2) {
            Text(
              m.edit.seq > 0
                ? (m.edit["tasks"] != nil ? "Изменить название списка" : "Редактирование")
                : (m.quoteText.isEmpty ? "Ответ · " : "Цитата · ")
                  + m.user(m.reply.s("uid")).s("name")
            ).font(.system(size: 13, weight: .semibold)).foregroundStyle(m.accent)
            Text(
              m.edit.seq > 0 ? m.edit.preview : m.quoteText.isEmpty ? m.reply.preview : m.quoteText
            ).lineLimit(2).font(
              .system(size: 13)
            ).foregroundStyle(Color.muted)
          }
          Spacer()
          Icon("xmark", "Отмена  Esc") { m.cancelAction() }
        }.padding(.horizontal, 10).padding(.vertical, 6).background(
          Color.surface, in: RoundedRectangle(cornerRadius: 11))
      }
      if m.uploading {
        HStack {
          ProgressView(value: m.progress)
          Icon("xmark", "Отмена") { m.uploadTask?.cancel() }
        }
      }
      if let recorder {
        HStack {
          Text("Идёт запись…")
          Spacer()
          Button("Отменить") {
            recorder.stop()
            recorder.deleteRecording()
            self.recorder = nil
          }
          Button("Отправить") {
            recorder.stop()
            m.upload(recorder.url)
            self.recorder = nil
          }.foregroundStyle(m.accent)
        }
      }
      HStack(alignment: .bottom, spacing: 12) {
        Icon("plus", "Добавить") { plus = true }.frame(width: 39, height: 39).background(
          Color.surface, in: Circle()
        ).padding(.bottom, 2)
          .popover(isPresented: $plus, arrowEdge: .top) {
            VStack(spacing: 2) {
              ActionLine("paperclip", "Фото или файл…", "⌘U") {
                plus = false
                if let f = pick() { m.upload(f) }
              }
              if let failed = m.failed {
                ActionLine("arrow.clockwise", "Повторить загрузку") {
                  plus = false
                  m.upload(failed)
                }
              }
              ActionLine("chart.bar.fill", "Новый опрос", "⇧⌘P") {
                plus = false
                m.modal = "poll"
              }
              if !m.saved {
                ActionLine("checklist", "Список дел", "⇧⌘L") {
                  plus = false
                  m.modal = "tasks"
                }
                ActionLine("paintpalette", "Оформление чата…") {
                  plus = false
                  m.modal = "style"
                }
              }
              if m.baseStyle.b("rainEffect") {
                ActionLine("cloud.rain", "Текст с дождём") {
                  plus = false
                  m.modal = "rain-new"
                }
              }
            }.padding(8).frame(width: 236).buttonStyle(.plain)
          }
        HStack(alignment: .bottom) {
          TextField(
            m.inDiscussion ? "Комментарий" : m.saved ? "Добавить заметку" : "Сообщение", text: text,
            axis: .vertical
          )
          .textFieldStyle(.plain).lineLimit(1...6).font(m.activeDesign.type(m.fontSize)).padding(
            .vertical, 11
          )
          .focused($focused)
          .modifier(MentionInput(text: text.wrappedValue, focused: focused))
          .onChange(of: focused) { _, v in m.writing = v }
          .onChange(of: m.composerFocus, initial: true) { _, _ in
            if m.modal.isEmpty && !m.focusSearch {
              DispatchQueue.main.async {
                focused = true
                m.writing = true
              }
            }
          }
          .onSubmit { m.send() }
          .onKeyPress(keys: [.return], phases: .down) { e in
            if e.modifiers.contains(.shift) { text.wrappedValue += "\n" } else { m.send() }
            return .handled
          }
          Icon("face.smiling", "Эмодзи и стикеры") { emojis = true }.padding(.bottom, 4).popover(
            isPresented: $emojis, arrowEdge: .top
          ) {
            ChatSymbols(text: text, shown: $emojis, selected: $symbolTab)
          }
        }.padding(.leading, 16).padding(.trailing, 6).background(
          Color.surface, in: RoundedRectangle(cornerRadius: 21)
        )
        .overlay {
          RoundedRectangle(cornerRadius: 21).strokeBorder(
            focused ? m.accent.opacity(0.38) : Color.divider)
        }
        if !text.wrappedValue.isEmpty {
          Icon(m.edit.seq > 0 ? "checkmark" : "arrow.up", "Отправить  ↩") { m.send() }.background(
            m.accent, in: Circle()
          )
          .foregroundStyle(Color.onAccent).padding(.bottom, 4).contextMenu {
            Button("Отправить без звука") { m.send(["silent": true]) }
          }
        } else {
          Icon("mic", "Голосовое или аудиофайл") { voice() }.padding(.bottom, 4).disabled(
            recorder != nil)
        }
      }
    }.padding(.horizontal, 18).padding(.vertical, 13).background(Color.sidebar.opacity(0.42))
      .onDisappear {
        m.writing = false
        recorder?.stop()
        recorder?.deleteRecording()
        recorder = nil
      }
  }
  func voice() {
    MediaAudio.shared.stop()
    guard m.base.hasPrefix("https:") else {
      if let url = pick() { m.upload(url) }
      return
    }
    Task {
      guard await AVAudioApplication.requestRecordPermission() else {
        m.hint("Разрешите микрофон в настройках macOS")
        return
      }
      do {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(
          UUID().uuidString + ".m4a")
        let rec = try AVAudioRecorder(
          url: url,
          settings: [
            AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 1,
          ])
        if rec.record() { recorder = rec } else { m.hint("Микрофон недоступен") }
      } catch { m.hint(error.localizedDescription) }
    }
  }
}
struct Together: View {
  @EnvironmentObject var m: Model
  @State var x = 0.25
  @State var last = Date.distantPast
  var body: some View {
    GeometryReader { g in
      ZStack {
        m.accent.frame(height: 1)
        ForEach(0..<2, id: \.self) { i in
          Circle().stroke(m.accent, lineWidth: 2).frame(width: 20, height: 20).shadow(
            color: m.accent, radius: abs(m.point - x) < 0.07 ? 10 : 0
          ).position(x: g.size.width * (i == 0 ? x : m.point), y: 15)
        }
      }.frame(height: 30).contentShape(Rectangle()).animation(
        .linear(duration: 0.1), value: m.point
      )
      .gesture(
        DragGesture(minimumDistance: 0).onChanged { v in
          x = min(1, max(0, v.location.x / g.size.width))
          if Date().timeIntervalSince(last) > 0.055 {
            m.emit("wave", x)
            last = Date()
          }
        })
    }.frame(height: 30).padding(.horizontal, 28)
  }
}
