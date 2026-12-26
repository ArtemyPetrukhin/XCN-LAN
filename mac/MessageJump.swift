import SwiftUI

struct MessageJump {
  enum Source {
    case reply, search, discussion, saved, chat, global, pending, later, link, pin, audio
    var returnsToChat: Bool {
      self == .pending || self == .later || self == .link || self == .pin || self == .audio
    }
    var title: String {
      switch self {
      case .reply: return "К ответу"
      case .search, .global: return "К результатам"
      case .discussion: return "К ветке"
      case .saved: return "В избранное"
      case .chat: return "В чат"
      case .pending, .later, .link, .pin, .audio: return "К чату"
      }
    }
  }
  let first: Int
  let origin: Int
  let phrase: String
  var source: Source
  var seq: Int
  var bookmark: ConversationSearch.Bookmark?
  var items: [Obj] = []
  var earlier = false
  var later = false
  var loading = true
  var error = ""
  var missing: Bool { !loading && error.isEmpty && !items.contains(where: { $0.seq == seq }) }
  var highlight: Int { loading || missing || !error.isEmpty ? 0 : seq }

  // Sync carries edits and tombstones from outside the last history page.
  // They may change a displayed row but must never bridge a history gap.
  mutating func merge(_ changes: [Obj]) {
    let latest = Dictionary(changes.map { ($0.seq, $0) }, uniquingKeysWith: { _, last in last })
    items = items.compactMap { item in
      let current = latest[item.seq] ?? item
      return current.b("deleted") ? nil : current
    }
  }
}

extension Model {
  var canJump: Bool { state.i("aroundAPI") >= 1 }
  func stopJump() {
    messageLinkRequest?.cancel()
    messageLinkRequest = nil
    jumpRequest?.cancel()
    jumpRequest = nil
    if jump != nil { jump = nil }
  }
  func followReply(_ item: Obj) {
    let seq = item.i("reply")
    if inDiscussion && discussion.seq == seq {
      let root = discussion.root
      if root.b("deleted") {
        hint("Исходное сообщение удалено")
        return
      }
      if !root.s("text").isEmpty {
        DocumentSession.openMessage(root, model: self, search: item.s("quote"))
      } else {
        hint(root.s("filename").isEmpty ? "Сообщение в начале ветки" : root.s("filename"))
      }
      return
    }
    openMessage(seq, source: .reply, origin: item.seq, phrase: item.s("quote"))
  }
  func openSavedSource(_ item: Obj) {
    let target = item.s("source")
    guard !chat(target).isEmpty else {
      hint("Эта беседа больше недоступна")
      return
    }
    let original = item.i("original")
    guard original > 0, canJump else { return }
    show(target)
    openMessage(original, source: .saved, origin: item.seq)
  }
  func openMessage(_ seq: Int, source: MessageJump.Source, origin: Int = 0, phrase: String = "") {
    guard seq > 0, canJump else { return }
    messageLinkRequest?.cancel()
    messageLinkRequest = nil
    loadWindow(MessageJump(first: seq, origin: origin, phrase: phrase, source: source, seq: seq))
  }
  func moveWindow(to seq: Int) {
    guard var page = jump, seq > 0 else { return }
    page.seq = seq
    page.error = ""
    page.items = []
    page.loading = true
    page.earlier = false
    page.later = false
    loadWindow(page)
  }
  private func loadWindow(_ requested: MessageJump) {
    let location = room
    let session = discussion.session
    menuSeq = 0
    jumpRequest?.cancel()
    jump = requested
    jumpRequest = Task { [weak self] in
      guard let self else { return }
      var page = requested
      do {
        let answer = try await self.api("around", ["room": location, "seq": page.seq])
        guard !Task.isCancelled, self.room == location, self.discussion.session == session else {
          return
        }
        page.items = answer.list("messages")
        guard let hit = page.items.first(where: { $0.seq == page.seq }) else {
          throw Problem("Сообщение не найдено")
        }
        if answer.i("thread") != self.discussion.seq {
          guard !self.inDiscussion, hit.i("thread") > 0 else {
            throw Problem("Сообщение в другой ветке")
          }
          if page.source == .discussion || page.source == .search {
            page.bookmark = self.conversationSearch?.bookmark(hit.seq)
          }
          self.openDiscussion(hit, located: true)
          if page.source != .saved && page.source != .global && !page.source.returnsToChat {
            page.source = .discussion
          }
        }
        page.earlier = answer.b("older")
        page.later = answer.b("newer")
        if self.state.i("cursor") > answer.i("cursor") { page.merge(self.messages) }
      } catch {
        guard !Task.isCancelled, self.room == location, self.discussion.session == session else {
          return
        }
        page.error = self.describe(error)
      }
      page.loading = false
      self.jump = page
      self.jumpRequest = nil
    }
  }
  func backFromMessage() {
    guard let page = jump else { return }
    stopJump()
    if page.source.returnsToChat {
      if inDiscussion { closeDiscussion() }
      return
    }
    if page.source == .global {
      show("")
      focusSearch = true
      return
    }
    if let saved = page.bookmark, inDiscussion {
      closeDiscussion()
      discussion.anchor = 0
      discussion.restoreSearch = saved
      searchThread = true
      return
    }
    if page.source == .saved { navigate(1) }
    if page.origin > 0 && !searchThread && timeline.contains(where: { $0.seq == page.origin }) {
      discussion.anchor = page.origin
    }
  }
  func latestMessages() {
    if jump?.source == .pending && !inDiscussion { markTimelineRead() }
    stopJump()
    searchThread = false
    if saved {
      collection = ""
      conversationSearch?.savedFilter = 0
    }
    discussion.anchor = timeline.last?.seq ?? 0
  }
  func syncWindow(_ snapshot: Obj) {
    guard var page = jump, !page.loading, page.error.isEmpty else { return }
    if snapshot.b("full") {
      moveWindow(to: page.seq)
      return
    }
    let changes = snapshot.list("messages").filter { $0.s("room") == room }
    guard !changes.isEmpty else { return }
    page.merge(changes)
    jump = page
  }
}

struct MessageJumpBar: View {
  @EnvironmentObject var m: Model
  let page: MessageJump
  var body: some View {
    HStack(spacing: 10) {
      Button {
        m.backFromMessage()
      } label: {
        Label(page.bookmark == nil ? page.source.title : "К результатам", systemImage: "chevron.left")
      }
      Spacer(minLength: 0)
      if page.seq != page.first {
        Icon("scope", "К исходному") { m.moveWindow(to: page.first) }
        Spacer(minLength: 0)
      }
      Button {
        m.latestMessages()
      } label: {
        Label("К новым", systemImage: "arrow.down.to.line")
      }
      .help("К новым сообщениям")
    }.font(.system(size: 13, weight: .medium)).foregroundStyle(m.accent)
      .padding(.horizontal, 18).frame(height: 42).background(Color.sidebar)
  }
}

struct MessageWindowEdge: View {
  @EnvironmentObject var m: Model
  let page: MessageJump
  let earlier: Bool
  var body: some View {
    if earlier ? page.earlier : page.later,
      let target = (earlier ? page.items.first : page.items.last)?.seq, target != page.seq
    {
      Button(earlier ? "Раньше в переписке" : "Позже в переписке") { m.moveWindow(to: target) }
        .foregroundStyle(m.accent).padding(.horizontal, 14).padding(.vertical, 8)
        .background(Color.sidebar, in: Capsule()).frame(maxWidth: .infinity).padding(.vertical, 8)
    }
  }
}

struct MessageWindowStatus: View {
  @EnvironmentObject var m: Model
  let page: MessageJump
  var body: some View {
    VStack(spacing: 10) {
      if page.loading {
        ProgressView().controlSize(.small)
        Text("Открываем сообщение…")
      } else if !page.error.isEmpty {
        Text(page.error)
        Button("Попробовать снова") { m.moveWindow(to: page.seq) }.foregroundStyle(m.accent)
      } else if page.missing {
        Text("Сообщение удалено")
      }
    }.font(.system(size: 13)).foregroundStyle(Color.muted).padding(14)
      .background(Color.sidebar, in: RoundedRectangle(cornerRadius: 13))
  }
}

struct MessageOriginLinks: View {
  @EnvironmentObject var m: Model
  let item: Obj
  let result: Bool
  let query: String
  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      if result {
        Button {
          m.conversationSearch?.focusResult(item.seq)
          m.openMessage(item.seq, source: .search, phrase: query)
        } label: {
          Label("Показать в переписке", systemImage: "arrow.up.right")
        }
      }
      if m.saved && item.i("original") > 0 {
        Button {
          m.openSavedSource(item)
        } label: {
          Label("Открыть оригинал", systemImage: "arrow.up.right")
        }
      }
    }.font(.system(size: 12, weight: .medium)).foregroundStyle(m.accent)
      .padding(.horizontal, 10).padding(.vertical, 6).background(
        Color.sidebar.opacity(0.94), in: RoundedRectangle(cornerRadius: 10))
  }
}
