import SwiftUI

private struct ResultPosition: Equatable {
  let seq: Int
  let inContext: Bool
  let size: CGSize
}
struct Dialog: View {
  @EnvironmentObject var m: Model
  @StateObject var find = ConversationSearch()
  var scope: ConversationSearch.Scope { find.scope(m, savedFilter: find.savedFilter) }
  var finding: Bool { scope.active || m.jump != nil }
  var selection: Int { m.jump?.highlight ?? find.selected }
  var results: [Obj]? {
    if let page = m.jump {
      return m.saved ? Array(page.items.reversed()) : page.items
    }
    guard finding else { return nil }
    guard find.request == scope else { return [] }
    let deleted = Set(m.entries(m.room).lazy.filter { $0.b("deleted") }.map(\.seq))
    let matches = find.items.filter { !deleted.contains($0.seq) }
    return m.saved ? matches : Array(matches.reversed())
  }
  @State private var exhausted: UUID?
  @State private var loadingEarlier = false
  @State var near = true
  // Preserve SwiftUI's structural identity if new messages arrive while
  // a reader is looking back. Changing stacks would reset the viewport.
  @State private var readingMeasuredRows = false
  @State var marker = 0
  var r: Obj { m.current }
  var list: [Obj] {
    let history: [Obj]
    if let results {
      if m.jump != nil || !m.saved || scope.advanced { return results }
      history = results
    } else {
      history = m.timeline
    }
    if !m.saved { return history }
    return history.filter { x in
      if !m.collection.isEmpty && x.s("collection") != m.collection { return false }
      let media = ["image", "video", "audio"].contains(where: { x.s("mime").hasPrefix($0) })
      switch find.savedFilter {
      case 1: return media
      case 2: return !media && !x.s("file").isEmpty
      case 3: return x.s("text").contains("http")
      case 4: return x.b("pin")
      default: return true
      }
    }.sorted { a, b in a.b("pin") != b.b("pin") ? a.b("pin") : a.seq > b.seq }
  }
  var last: Int { m.timeline.last?.seq ?? 0 }
  var body: some View {
    VStack(spacing: 0) {
      if m.inDiscussion { DiscussionHeader() } else { header }
      if !m.inDiscussion && !m.saved && !finding && !m.searchThread && r["later"] != nil {
        LaterBar(room: r)
      }
      if !m.inDiscussion && !m.saved && !finding && !m.searchThread && r.i("unread") > 0 {
        if m.pendingMain && m.canJump { MainInbox() }
        UnreadDiscussion()
      }
      if !m.inDiscussion && !m.saved && !finding && !m.searchThread,
        let mark = r["messagePin"] as? Obj {
        MessagePinBar(mark: mark)
      }
      if let page = m.jump {
        MessageJumpBar(page: page)
      } else if m.searchThread || m.saved {
        ConversationSearchBar(find: find, scope: scope)
      }
      if m.saved && m.jump == nil {
        SavedFilters(filter: $find.savedFilter)
      }
      thread
        .modifier(ChatMotion(fx: m.activeDesign.motionFX, paused: !m.modal.isEmpty))
        .background(ChatBackdrop(design: m.activeDesign, photo: m.shownPhoto))
      if m.together && !m.inDiscussion { Together() }
      if !m.readOnly { Composer() }
    }.modifier(MessageActionsOverlay(results: results))
      .onAppear {
        m.conversationSearch = find
        if let saved = m.discussion.restoreSearch, m.searchThread, !m.inDiscussion {
          m.discussion.restoreSearch = nil
          find.restore(saved, in: m)
        }
      }
      .onDisappear {
        if m.conversationSearch === find { m.conversationSearch = nil }
        find.cancel()
      }
      .onChange(of: m.searchThread) { _, v in
        if !v {
          find.clear()
        }
      }
      .onChange(of: scope, initial: true) { _, _ in find.begin(scope, in: m) }
      .onChange(of: m.state.i("cursor")) { _, _ in find.refresh(m) }
      .dropDestination(for: URL.self) { items, _ in
        m.attachFiles(items)
      }
      .onAppear { marker = m.readThrough }
      .onChange(of: r.i("firstUnread")) { _, _ in m.checkReadRange() }
      .onChange(of: m.modal) { _, value in if value.isEmpty { readVisible() } }
      .onChange(of: m.connected) { _, online in if online { readVisible() } }
      #if QA
        .onChange(of: m.testWindowActive) { _, active in if active == true { readVisible() } }
      #endif
      .onReceive(
        NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)
      ) { _ in readVisible() }
      .onReceive(
        NotificationCenter.default.publisher(for: NSWindow.didBecomeKeyNotification, object: App.delegate.window)
      ) { _ in readVisible() }
  }
  private func readVisible() {
    if m.jump?.source == .pending {
      m.read(m.visibleResult)
    } else if m.pendingMain {
      m.checkReadRange()
    } else if near && !finding && !m.discussion.loading && m.discussion.anchor == 0 {
      m.read(last)
    }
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
                    ? m.presence(m.other(r))
                    : "Участников · \(r.list("people").count)") : m.typing
              ).font(.system(size: 12)).foregroundStyle(
                !m.typing.isEmpty || (r.s("kind") == "direct" && m.isOnline(m.other(r)))
                  ? m.accent : Color.muted)
            }.lineLimit(1)
          }
        }
        Spacer()
        Icon("photo.on.rectangle", "Вложения") { m.modal = "gallery" }
        Icon("bookmark", "Избранное") { m.navigate(1) }
        Icon("magnifyingglass", "Найти в чате  ⌘F") {
          if m.jump != nil { m.stopJump(); m.searchThread = true }
          else { m.searchThread.toggle() }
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
    let history = m.book.rooms[m.room]
    if m.inDiscussion {
      if m.discussion.loading {
        ProgressView().controlSize(.small).frame(maxWidth: .infinity).padding(.top, 10)
      } else if !m.discussion.failure.isEmpty {
        Button("Повторить загрузку") { m.fetchDiscussion(older: !m.discussion.comments.isEmpty) }
          .foregroundStyle(m.accent).frame(maxWidth: .infinity).help(m.discussion.failure)
      } else if m.discussion.more {
        Button("Предыдущие комментарии") { m.fetchDiscussion(older: true) }
          .foregroundStyle(m.accent).modifier(WallpaperLabel(enabled: m.readingSurface))
          .frame(maxWidth: .infinity).padding(.top, 8)
      }
    } else if exhausted != m.book.generation && !finding, let history, history.loaded >= 60,
      let first = history.oldestLoaded
    {
      Button("Загрузить ещё") {
        guard !loadingEarlier else { return }
        let visible = history.main.first { !$0.b("contextOnly") }?.seq
        let session = m.discussion.session
        let generation = m.book.generation
        loadingEarlier = true
        Task { @MainActor in
          defer { loadingEarlier = false }
          guard session == m.discussion.session, generation == m.book.generation,
            let finished = await m.loadEarlier(before: first),
            session == m.discussion.session, generation == m.book.generation else { return }
          exhausted = finished ? generation : nil
          if !m.saved, !finding, let visible {
            DispatchQueue.main.async {
              if session == m.discussion.session, !finding { proxy.scrollTo(visible, anchor: .top) }
            }
          }
        }
      }.disabled(loadingEarlier).foregroundStyle(m.accent)
        .modifier(WallpaperLabel(enabled: m.readingSurface)).frame(maxWidth: .infinity)
    }
  }
  // Large changes of row height (a poll followed by stickers, for example)
  // invalidate the estimated bottom offset during a width or theme change.
  // Use measured rows for short transcripts and bounded context windows.
  @ViewBuilder private func transcript<Rows: View>(_ count: Int, @ViewBuilder rows: () -> Rows) -> some View {
    if m.jump != nil || (!finding && (count <= 24 || readingMeasuredRows)) {
      VStack(alignment: .leading, spacing: 0, content: rows)
    } else {
      LazyVStack(alignment: .leading, spacing: 0, content: rows)
    }
  }
  var thread: some View {
    let items = list
    let showPending = !finding || (m.saved && m.jump == nil && scope.includesPendingNotes)
    let queued = showPending ? m.pendingHere : []
    let illustrated = m.readingSurface
    return ScrollViewReader { proxy in
      VStack(spacing: 0) {
        if !finding && !m.saved && !m.searchThread && m.state.i("messagePinAPI") == 0,
          let pinned = items.last(where: { $0.b("pin") }) {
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
            transcript(items.count + queued.count) {
              if let page = m.jump {
                MessageWindowEdge(page: page, earlier: !m.saved)
                if page.missing { MessageWindowStatus(page: page).frame(maxWidth: .infinity) }
              } else if m.saved {
                outgoing(queued)
              } else if !finding {
                older(proxy)
              }
              ForEach(Array(items.enumerated()), id: \.element.seq) { i, msg in
                let previous = i == 0 ? Obj() : items[i - 1]
                let moment = ChatClock.shared.stamp(msg)
                let prior = ChatClock.shared.stamp(previous)
                let group = !m.saved && i > 0 && previous.s("uid") == msg.s("uid") && moment.joins(prior)
                // One stable layout child per seq, regardless of date or unread separators.
                VStack(alignment: .leading, spacing: 0) {
                  if !m.saved && (scope.bounds.isEmpty || m.jump != nil)
                    && (i == 0 || moment.key != prior.key) {
                    let label = Text(moment.day).font(.system(size: 11, weight: .medium))
                      .foregroundStyle(Color.muted).padding(.horizontal, 12).padding(.vertical, 5)
                      .background(Color.sidebar.opacity(0.86), in: Capsule())
                    Group {
                      if m.canBrowseDates && moment.key > 0 {
                        Button { m.showCalendar(moment.key) } label: { label }
                          .help("Перейти к дате")
                      } else { label }
                    }.frame(maxWidth: .infinity).padding(.top, 11)
                  }
                  if !finding && !m.saved && marker > 0 && msg.seq > marker && previous.seq <= marker
                    && msg.s("uid") != m.me
                  {
                    Text("Непрочитанные").font(.caption).foregroundStyle(m.accent)
                      .modifier(WallpaperLabel(enabled: illustrated))
                      .frame(maxWidth: .infinity).padding(.top, 12)
                  }
                  messageRow(msg, grouped: group)
                    .background {
                      if finding && msg.seq == selection {
                        if !m.saved {
                          RoundedRectangle(cornerRadius: 12).fill(m.accent.opacity(0.11))
                            .padding(.horizontal, -7).padding(.vertical, -3)
                        }
                        VisibleMessage(seq: msg.seq)
                      } else if !finding && !m.searchThread && m.inDiscussion
                        && (msg.seq == last || !m.canJump) {
                        VisibleMessage(seq: msg.seq)
                      } else if !finding && !m.searchThread && m.pendingMain && msg.seq >= r.i("firstUnread") {
                        VisibleMessage(seq: msg.seq, main: true)
                      }
                    }
                    .overlay {
                      if m.saved && finding && msg.seq == selection {
                        RoundedRectangle(cornerRadius: 15)
                          .strokeBorder(m.accent.opacity(0.74), lineWidth: 1)
                          .allowsHitTesting(false)
                      }
                    }
                    .padding(.top, m.gap(group)).transition(.opacity)
                }.id(msg.seq)
              }
              if let page = m.jump { MessageWindowEdge(page: page, earlier: m.saved) }
              if m.saved && !finding { older(proxy) }
              if !m.saved { outgoing(queued) }
              Color.clear.frame(height: 12).id("end")
            }.padding(.horizontal, 18)
              .onGeometryChange(for: Bool.self) { frame in
                frame.frame(in: .named("chat")).maxY <= g.size.height + 24
              } action: { atBottom in
                guard !finding else { return }
                near = m.saved || atBottom
                readingMeasuredRows = !near && (readingMeasuredRows || items.count + queued.count <= 24)
                if near && !m.discussion.loading && m.discussion.anchor == 0 { m.read(last) }
              }
          }.defaultScrollAnchor(m.jump != nil ? .center : (m.saved ? .top : .bottom))
            .coordinateSpace(name: "chat")
            .overlay {
              if let page = m.jump, page.loading || !page.error.isEmpty {
                MessageWindowStatus(page: page)
              } else if finding && m.jump == nil && items.isEmpty && queued.isEmpty {
                ConversationSearchNotice(find: find)
              } else if !finding && items.isEmpty && !m.discussion.loading && m.discussion.failure.isEmpty
                && !m.readOnly
                && queued.isEmpty
              {
                VStack(spacing: 12) {
                  Image(
                    systemName: m.inDiscussion
                      ? "bubble.left.and.bubble.right" : m.saved ? "bookmark" : "bubble.left"
                  ).font(.largeTitle)
                  Text(
                    m.inDiscussion
                      ? "Напишите первый комментарий"
                      : !finding
                        ? (m.saved
                          ? "Сохраните сообщение или добавьте заметку" : "Начните разговор")
                        : "Ничего не найдено")
                  if !m.inDiscussion && !m.saved && !finding && m.current.s("kind") == "group"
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
              if !near && !finding {
                Icon("arrow.down", "К новым") { proxy.scrollTo("end", anchor: .bottom) }.background(
                  Color.selected, in: Circle()
                ).padding()
              }
            }
            .onChange(of: selection, initial: true) { _, seq in
              guard finding && seq > 0 else { return }
              DispatchQueue.main.async {
                guard selection == seq else { return }
                proxy.scrollTo(seq, anchor: .center)
              }
            }
            .onChange(of: finding) { _, active in
              if !active && near && !m.saved && m.discussion.anchor == 0 {
                DispatchQueue.main.async {
                  guard m.jump == nil, find.request == nil else { return }
                  proxy.scrollTo("end", anchor: .bottom)
                }
              }
            }
            .onChange(of: queued.last?.selfKey) { _, cid in
              guard let cid, showPending else { return }
              DispatchQueue.main.async {
                guard m.jump == nil, find.request == nil || (m.saved && scope.includesPendingNotes),
                  m.pendingHere.contains(where: { $0.selfKey == cid }) else { return }
                proxy.scrollTo(cid, anchor: m.saved ? .top : .bottom)
              }
            }
            .task(id: ResultPosition(seq: selection, inContext: m.jump != nil, size: g.size)) {
              // A replacement result page and a resize both invalidate LazyVStack's
              // estimated row positions. Give AppKit a second layout pass only
              // if the first one still left the selected row outside the window.
              guard finding, selection > 0 else { return }
              let selected = selection
              for delay in [80, 160] {
                try? await Task.sleep(for: .milliseconds(delay))
                guard !Task.isCancelled, selection == selected else { return }
                if delay > 80 && (m.visibleResult == selected || NSApp.currentEvent?.type == .scrollWheel) {
                  if m.jump?.source == .pending { m.read(m.visibleResult) }
                  return
                }
                proxy.scrollTo(selected, anchor: .center)
              }
            }
            .onChange(of: g.size.height) { _, _ in
              if near && !m.saved && !finding {
                DispatchQueue.main.async {
                  guard m.jump == nil, find.request == nil else { return }
                  proxy.scrollTo("end", anchor: .bottom)
                }
              }
            }
            .onChange(of: last, initial: true) { old, v in
              let own = items.last?.s("uid") == m.me
              let key = m.draftKey
              if (old == v || near || own) && !finding && !m.saved && m.discussion.target == 0
              {
                DispatchQueue.main.async {
                  guard key == m.draftKey, m.jump == nil, m.discussion.anchor == 0, find.request == nil else { return }
                  proxy.scrollTo("end", anchor: .bottom)
                  m.read(v)
                }
              }
            }
            .onChange(of: m.discussion.anchor, initial: true) { _, seq in
              guard seq > 0 else { return }
              DispatchQueue.main.async {
                guard m.discussion.anchor == seq, m.jump == nil, find.request == nil else { return }
                proxy.scrollTo(seq, anchor: .center)
                m.discussion.anchor = 0
                if m.inDiscussion { m.read(seq) }
              }
            }
        }
      }
    }
    // A context window reuses seq values from the regular timeline, with
    // different neighbours and offsets. Give it a fresh scroll coordinator.
    .id(m.jump?.highlight ?? 0)
  }
  @ViewBuilder private func outgoing(_ items: [Obj]) -> some View {
    ForEach(items, id: \.selfKey) { x in
      PendingMessage(item: x).id(x.selfKey)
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
      let match = m.jump.map { $0.first == msg.seq && $0.seq == msg.seq ? $0.phrase : "" }
      Bubble(item: msg, group: grouped, query: match ?? scope.term, result: scope.active && m.jump == nil)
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
  let query: String
  let result: Bool
  var mine: Bool { item.s("uid") == m.me && !m.saved }
  var author: String { m.saved && !item.s("author").isEmpty ? item.s("author") : item.s("uid") }
  var seen: Bool {
    let root = item.i("thread")
    if root > 0 && m.splitReads { return m.threadCursor(root, key: "others") >= item.seq }
    return m.current.list("people").contains { $0.s("uid") != m.me && $0.i("seen") >= item.seq }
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
          if m.saved {
            SavedEntryHeading(item: item, author: author)
          } else if !mine && !group && showAvatar {
            Text(m.user(author).s("name")).font(.system(size: 13, weight: .semibold))
              .foregroundStyle(tintFor(m.user(author).s("nick")))
              .lineLimit(1).modifier(WallpaperLabel(enabled: m.readingSurface))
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
          if m.canJump && (result || m.saved && item.i("original") > 0) {
            MessageOriginLinks(item: item,result: result,query: query)
          }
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
      !sticker && !poll && !taskList && !sharedDesign && !m.saved && (mine || design.showIncoming || m.shownPhoto != nil)
    let solid = mine && design.solid && bubble
    let mentioned = !mine && (item["mentions"] as? [String] ?? []).contains(m.me)
    return VStack(alignment: .leading, spacing: 6) {
      if mentioned {
        Label("Вас упомянули", systemImage: "at")
          .font(.system(size: 11, weight: .semibold)).foregroundStyle(m.accent)
      }
      if item.b("forwarded") {
        let uid = item.s("forwardAuthor")
        Label(uid.isEmpty ? "Переслано без имени" : "Переслано · " + m.user(uid).s("name"),
              systemImage: "arrowshape.turn.up.right")
          .font(.system(size: 12, weight: .medium)).lineLimit(2)
          .foregroundStyle(solid ? Color.onAccent : Color.text.opacity(0.82))
          .modifier(WallpaperLabel(enabled: !bubble && m.readingSurface))
      }
      if !item.s("quote").isEmpty {
        let citation = VStack(alignment: .leading, spacing: 2) {
          Text(m.user(item.s("author")).s("name")).fontWeight(.semibold).foregroundStyle(
            solid ? Color.onAccent : m.accent)
          Text(item.s("quote")).lineLimit(2).opacity(0.8)
        }.font(.system(size: 12)).padding(.leading, 8).overlay(alignment: .leading) {
          (solid ? Color.onAccent : m.accent).frame(width: 2)
        }
        if m.canJump && item.i("reply") > 0 {
          Button { m.followReply(item) } label: { citation.contentShape(Rectangle()) }
            .buttonStyle(.plain).help("Перейти к исходному сообщению")
        } else { citation }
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
        if !sticker && !poll && !taskList && !sharedDesign && query.isEmpty,
          let url = m.referenceIn(item)
        {
          MessageReference(url: url, solid: solid)
        } else if !sticker && !poll && !taskList && !sharedDesign && !item.s("text").isEmpty {
          let excerpt = MessageExcerpt(item: item, model: m, query: query, solid: solid)
          VStack(alignment: .leading, spacing: 4) {
            Text(excerpt.text).font(design.type(m.fontSize)).textSelection(.enabled)
              .environment(\.openURL, OpenURLAction { m.openMention($0, item: item) })
              .fixedSize(horizontal: false, vertical: true)
              .tint(solid ? Color.onAccent : m.accent)
            if excerpt.folded {
              ReadInFull(item: item, query: excerpt.search, solid: solid)
            }
          }
        }
        if !m.saved {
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
                enabled: m.readingSurface && !bubble
                  && (design.time || mine || item.b("pin") || item.b("edited")))
            )
            .fixedSize()
            .help(ChatClock.shared.stamp(item).full)
        }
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
  @State var plus = false
  @State var emojis = false
  @State var symbolTab = 0
  @State private var longFocus = false
  @State private var cursor = ComposerCursor()
  private var scope: String { m.draftKey + ":" + String(m.edit.seq) }
  @FocusState var focused: Bool
  var text: Binding<String> {
    let key = m.draftKey
    let editID = m.edit.seq
    return Binding(
      get: { editID > 0 ? m.editText : m.drafts[key] ?? "" },
      set: {
        guard key == m.draftKey, editID == m.edit.seq else { return }
        let before = editID > 0 ? m.editText : m.drafts[key] ?? ""
        if LongComposer.needed(before) != LongComposer.needed($0) {
          cursor.capture(key: scope, text: $0)
        }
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
        ActionPreview()
      }
      if !m.inDiscussion, let failed = m.failedThreadUpload {
        Button {
          m.openDiscussion(["room": m.room, "thread": failed.context.i("thread")])
        } label: {
          HStack {
            Image(systemName: "exclamationmark.circle").foregroundStyle(Color.danger)
            Text("Ветка · Не загружено · " + failed.name).lineLimit(1)
            Image(systemName: "chevron.right").foregroundStyle(Color.muted)
          }.font(.system(size: 13)).padding(.vertical, 7).padding(.horizontal, 12)
            .background(Color.surface, in: Capsule())
        }.buttonStyle(.plain)
      }
      if let transfer = m.transferHere { TransferBar(item: transfer) }
      if let capture = m.recording {
        VoiceControls(voice: capture)
      } else {
        let limit = m.edit["tasks"] != nil ? 120 : messageLimit
        let count = text.wrappedValue.messageBody.unicodeScalars.count
        if m.transferHere == nil { MessageLengthBar(count: count, limit: limit) }
        inputRow(overLimit: count > limit, empty: count == 0)
      }
    }.padding(.horizontal, 18).padding(.vertical, 13).background(Color.sidebar.opacity(0.42))
      .onDisappear { m.writing = false }
  }
  private func inputRow(overLimit: Bool, empty: Bool) -> some View {
    HStack(alignment: .bottom, spacing: 12) {
      Icon("plus", "Добавить") { plus = true }.frame(width: 39, height: 39).background(
        Color.surface, in: Circle()
      ).padding(.bottom, 2)
        .popover(isPresented: $plus, arrowEdge: .top) {
          VStack(spacing: 2) {
            ActionLine("paperclip", "Фото или файл…", "⌘U") {
              plus = false
              m.pickAttachments()
            }
            ActionLine("chart.bar.fill", "Новый опрос", "⇧⌘P") {
              plus = false
              m.modal = "poll"
            }
            if !m.saved {
              if m.canSchedule {
                ActionLine("calendar.badge.clock", "Отправить позже", "⌥⌘↩") {
                  plus = false
                  m.showScheduled()
                }
              }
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
        if LongComposer.needed(text.wrappedValue) {
          LongComposer(text: text, active: $longFocus, cursor: cursor, scope: scope, size: m.fontSize,
            design: m.activeDesign.font, focusRequest: m.composerFocus,
            allowFocus: m.modal.isEmpty && !m.focusSearch && !m.finding && !m.searchThread, submit: { m.send() })
            .id(scope)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 11)
            .modifier(MentionInput(text: text.wrappedValue, focused: longFocus))
            .onChange(of: longFocus) { _, v in m.writing = v }
            .onDisappear { longFocus = false }
        } else {
          TextField(
            m.editingCaption ? "Подпись" : m.inDiscussion ? "Комментарий" : m.saved ? "Добавить заметку" : "Сообщение", text: text,
            axis: .vertical
          )
          .textFieldStyle(.plain).lineLimit(1...6).font(m.activeDesign.type(m.fontSize)).padding(
            .vertical, 11
          )
          .focused($focused)
          .modifier(MentionInput(text: text.wrappedValue, focused: focused))
          .onChange(of: focused) { _, v in m.writing = v }
          .onChange(of: m.composerFocus, initial: true) { _, request in
            if m.modal.isEmpty && !m.focusSearch && !m.finding && !m.searchThread {
              let key = scope
              DispatchQueue.main.async {
                guard m.composerFocus == request, scope == key, m.modal.isEmpty,
                  !m.focusSearch, !m.finding, !m.searchThread, !LongComposer.needed(text.wrappedValue) else { return }
                focused = true
                m.writing = true
                DispatchQueue.main.async {
                  if focused, m.composerFocus == request, scope == key,
                    let editor = App.delegate.window?.firstResponder as? NSTextView {
                    cursor.apply(key: scope, to: editor)
                  }
                }
              }
            }
          }
          .onSubmit { m.send() }
          .onKeyPress(keys: [.return], phases: .down) { e in
            if e.modifiers.contains(.shift) { text.wrappedValue += "\n" } else { m.send() }
            return .handled
          }
        }
        if m.canSchedule, m.current.obj("scheduled").i("count") > 0 {
          ScheduleClock().padding(.bottom,4)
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
          focused || longFocus ? m.accent.opacity(0.38) : Color.divider)
      }
      if m.edit.seq > 0 {
        let comparing = m.editor.conflict != nil
        let label = comparing ? "Сравнить версии" : m.removingCaption ? "Убрать подпись" : "Сохранить изменения  ↩"
        Icon(comparing ? "rectangle.split.2x1" : "checkmark", label) {
          m.saveEdit()
        }.background(m.accent, in: Circle()).foregroundStyle(Color.onAccent).padding(.bottom, 4)
          .disabled(m.editingBusy || (!comparing && (overLimit || (!m.removingCaption && empty))))
      } else if !empty {
        Icon("arrow.up", "Отправить  ↩") { m.send() }.background(
          m.accent, in: Circle()
        )
        .foregroundStyle(Color.onAccent).padding(.bottom, 4).disabled(overLimit).opacity(overLimit ? 0.45 : 1).contextMenu {
          if m.canSchedule { Button("Отправить позже") { m.showScheduled() } }
          Button("Отправить без звука") { m.send(["silent": true]) }
        }
      } else {
        Icon("mic", m.base.hasPrefix("https:") ? "Голосовое" : "Выбрать аудиофайл") {
          m.startVoice()
        }.padding(.bottom, 4).disabled(m.transferHere != nil)
      }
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
