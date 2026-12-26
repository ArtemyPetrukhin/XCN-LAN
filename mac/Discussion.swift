import SwiftUI

struct Discussion {
  let session = UUID()
  var seq = 0
  var root: Obj = [:]
  var comments: [Obj] = []
  var loading = false
  var more = false
  var before: Int?
  var failure = ""
  var target = 0
  var anchor = 0
  var pending: [Obj] = []
  var parentReply: Obj = [:]
  var parentQuote = ""
  var restoreSearch: ConversationSearch.Bookmark?

  mutating func merge(_ changes: [Obj]) {
    var byID = Dictionary(uniqueKeysWithValues: comments.map { ($0.seq, $0) })
    for message in changes {
      if message.seq == seq {
        root = message
      } else if message.i("thread") == seq {
        if message.b("deleted") {
          byID.removeValue(forKey: message.seq)
        } else {
          byID[message.seq] = message
        }
      }
    }
    comments = byID.values.sorted { $0.seq < $1.seq }
  }
}

extension Model {
  var inDiscussion: Bool { discussion.seq > 0 }
  var readOnly: Bool { inDiscussion && (discussion.root.isEmpty || discussion.root.b("deleted")) }
  var draftKey: String { inDiscussion ? room + "#thread-" + String(discussion.seq) : room }
  var timeline: [Obj] { inDiscussion ? discussion.comments : history(room) }

  func openDiscussion(_ item: Obj, located: Bool = false) {
    guard !saved, item.s("room") == room else { return }
    let isComment = item.i("thread") > 0
    let seq = isComment ? item.i("thread") : item.seq
    guard seq > 0 else { return }
    let root = isComment ? book.message(seq) ?? [:] : item
    if !located { stopJump() }
    var next = Discussion(seq: seq, root: root, target: isComment && !located ? item.seq : 0)
    next.parentReply = reply
    next.parentQuote = quoteText
    discussion = next
    resetDiscussionUI()
    reply = [:]
    quoteText = ""
    composerFocus += 1
    fetchDiscussion()
  }

  func closeDiscussion() {
    guard inDiscussion else { return }
    stopJump()
    reply = discussion.parentReply
    quoteText = discussion.parentQuote
    let main = history(room)
    // Returning to the latest post uses the transcript's native bottom anchor.
    let anchor = main.last?.seq == discussion.seq ? 0 : main.first { $0.seq == discussion.seq }?.seq ?? 0
    discussion = Discussion(anchor: anchor)
    resetDiscussionUI()
    composerFocus += 1
  }

  private func resetDiscussionUI() {
    cancelVoice()
    menuSeq = 0
    hoveredSeq = 0
    searchThread = false
    quoteSource = [:]
    modal = ""
  }

  func fetchDiscussion(older: Bool = false) {
    guard inDiscussion, !discussion.loading else { return }
    let id = discussion.session
    let seq = discussion.seq
    let destination = room
    // A sync can include an edit from outside the loaded page. Keep the pagination
    // cursor independent of the first rendered comment so intervening pages remain reachable.
    let previous = older ? discussion.before : nil
    discussion.loading = true
    discussion.failure = ""
    discussion.pending = []
    Task {
      do {
        var before = previous
        repeat {
          var params: Obj = ["room": destination, "seq": seq]
          if let before { params["before"] = before }
          let page = try await api("thread", params)
          guard id == discussion.session, destination == room else { return }
          let comments = page.list("messages")
          var next = discussion
          if previous == nil && before == nil { next.comments = [] }
          next.root = page.obj("root")
          next.merge(comments + next.pending)
          next.more = comments.count == 100
          let earliest = comments.last?.seq
          next.before = earliest
          let shouldContinue = next.target > 0 && next.more && (earliest ?? 0) > next.target
          if !shouldContinue {
            next.loading = false
            next.pending = []
            next.anchor = previous ?? next.target
            next.target = 0
          }
          discussion = next
          guard shouldContinue else { break }
          before = earliest
        } while true
      } catch {
        guard id == discussion.session else { return }
        discussion.failure = describe(error)
        discussion.loading = false
        discussion.pending = []
      }
    }
  }

  func syncDiscussion(_ changes: [Obj]) {
    guard inDiscussion else { return }
    let seq = discussion.seq
    let deltas = changes.filter { $0.s("room") == room && ($0.seq == seq || $0.i("thread") == seq) }
    guard !deltas.isEmpty else { return }
    var next = discussion
    if next.loading { next.pending += deltas }
    next.merge(deltas)
    discussion = next
    if next.root.b("deleted") {
      modal = ""
      menuSeq = 0
      cancelAction()
    }
  }

  func messageContext() -> Obj {
    var data = Obj()
    if saved && !collection.isEmpty, let key = collectionKeys[collection] {
      data["collectionKey"] = key
    }
    if inDiscussion { data["thread"] = discussion.seq }
    if reply.seq > 0 {
      data["reply"] = reply.seq
      if !quoteText.isEmpty { data["quoteText"] = quoteText }
    }
    return data
  }

  func beginQuote(_ item: Obj) {
    guard !readOnly, !item.preview.isEmpty else { return }
    menuSeq = 0
    if !writing, let text = NSApp.keyWindow?.firstResponder as? NSTextView,
      text.string == item.preview,
      let range = Range(text.selectedRange(), in: text.string)
    {
      let selection = String(text.string[range])
      if validQuotation(selection) {
        respond(item, quote: selection)
        return
      }
    }
    quoteSource = item
    modal = "quote"
  }
}

func commentCount(_ count: Int) -> String {
  let suffix: String
  switch (count % 100, count % 10) {
  case (11...14, _): suffix = "комментариев"
  case (_, 1): suffix = "комментарий"
  case (_, 2...4): suffix = "комментария"
  default: suffix = "комментариев"
  }
  return "\(count) \(suffix)"
}

struct DiscussionHeader: View {
  @EnvironmentObject var m: Model
  var body: some View {
    let source = m.discussion.root
    return VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 10) {
        Icon("chevron.left", "Назад к чату  Esc") { m.closeDiscussion() }
        VStack(alignment: .leading, spacing: 2) {
          Text("Ветка").font(.system(size: 17, weight: .semibold))
          Text(m.title(m.current)).font(.system(size: 12)).foregroundStyle(Color.muted).lineLimit(1)
        }
        Spacer()
        Icon("magnifyingglass", "Найти в ветке  ⌘F") {
          if m.jump != nil { m.stopJump(); m.searchThread = true }
          else { m.searchThread.toggle() }
        }
        if !source.isEmpty {
          Text(commentCount(source.i("comments"))).font(.system(size: 12, weight: .medium))
            .foregroundStyle(m.accent).padding(.horizontal, 10).padding(.vertical, 5)
            .background(m.accent.opacity(0.1), in: Capsule())
        }
      }
      if !source.isEmpty && !source.b("deleted") {
        HStack(alignment: .top, spacing: 11) {
          Avatar(uid: source.s("uid"), size: 32)
          VStack(alignment: .leading, spacing: 4) {
            HStack {
              Text(m.user(source.s("uid")).s("name")).fontWeight(.semibold).lineLimit(1)
              Text(ChatClock.shared.stamp(source).compact).foregroundStyle(Color.muted).font(.system(size: 11))
            }
            Text(source.preview).lineLimit(3).textSelection(.enabled)
            if MessageExcerpt.needsReading(source.s("text")) {
              ReadInFull(item: source)
            }
          }
          Spacer(minLength: 0)
          Icon("arrowshape.turn.up.left", "Ответить на исходное сообщение") { m.respond(source) }
          Icon("text.quote", "Цитировать фрагмент") { m.beginQuote(source) }
        }.font(.system(size: 13)).padding(11)
          .background(Color.surface, in: RoundedRectangle(cornerRadius: 13))
      } else if source.b("deleted") {
        Label("Сообщение удалено. Ветка доступна только для чтения.", systemImage: "lock")
          .font(.system(size: 13)).foregroundStyle(Color.muted)
      }
    }.padding(.horizontal, 18).padding(.vertical, 11).background(Color.sidebar)
  }
}

struct DiscussionLink: View {
  @EnvironmentObject var m: Model
  let item: Obj
  var body: some View {
    let count = item.i("comments")
    let hasNew = m.splitReads
      ? m.current.obj("discussions").obj(String(item.seq)).i("count") > 0
      : m.entries(m.room).contains {
      $0.i("thread") == item.seq && $0.seq > m.current.i("seen")
        && !$0.b("deleted") && $0.s("uid") != m.me
    }
    return Button {
      m.openDiscussion(item)
    } label: {
      HStack(spacing: 6) {
        Image(systemName: "bubble.left.and.bubble.right")
        Text(commentCount(count))
        if hasNew { Circle().fill(m.accent).frame(width: 6, height: 6) }
        Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold))
      }.font(.system(size: 12, weight: .medium)).foregroundStyle(m.accent)
        .padding(.horizontal, 10).padding(.vertical, 6)
        .background(Color.sidebar.opacity(0.96), in: Capsule()).contentShape(Capsule())
    }.help("Открыть ветку")
  }
}

struct UnreadDiscussion: View {
  @EnvironmentObject var m: Model
  var body: some View {
    let seen = m.current.i("seen")
    if m.splitReads && m.canJump {
      ThreadInbox()
    } else if let comment = m.entries(m.room).first(where: {
      $0.i("thread") > 0 && !$0.b("deleted") && $0.s("uid") != m.me
        && $0.seq > seen
    }) {
      Button {
        m.openDiscussion(comment)
      } label: {
        HStack(spacing: 8) {
          Image(systemName: "bubble.left.and.bubble.right.fill").foregroundStyle(m.accent)
          Text("Новый комментарий").fontWeight(.semibold)
          Text(comment.preview).foregroundStyle(Color.muted).lineLimit(1)
          Spacer(minLength: 0)
          Image(systemName: "chevron.right").foregroundStyle(m.accent)
        }.font(.system(size: 13)).padding(.horizontal, 18).frame(height: 36)
          .background(Color.sidebar).contentShape(Rectangle())
      }.help("Открыть ветку")
    }
  }
}

struct DiscussionSearchHit: View {
  @EnvironmentObject var m: Model
  let item: Obj
  var body: some View {
    Button {
      if m.canJump {
        m.openMessage(item.seq, source: .discussion, phrase: m.conversationSearch?.query ?? "")
      } else { m.openDiscussion(item) }
    } label: {
      HStack(spacing: 10) {
        Avatar(uid: item.s("uid"), size: 30)
        VStack(alignment: .leading, spacing: 4) {
          Label(
            "Комментарий · " + m.user(item.s("uid")).s("name"),
            systemImage: "bubble.left.and.bubble.right"
          )
          .font(.system(size: 12, weight: .semibold)).foregroundStyle(m.accent)
          Text(item.preview).lineLimit(3).multilineTextAlignment(.leading)
        }
        Spacer()
        Image(systemName: "chevron.right").foregroundStyle(Color.muted)
      }.padding(11).background(Color.sidebar, in: RoundedRectangle(cornerRadius: 13))
    }.help("Открыть ветку")
  }
}

private func validQuotation(_ text: String) -> Bool {
  !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && text.unicodeScalars.count <= 500
}

struct QuotePicker: View {
  @EnvironmentObject var m: Model
  @State private var selected = ""
  var body: some View {
    let item = m.quoteSource
    return VStack(alignment: .leading, spacing: 12) {
      HStack {
        Avatar(uid: item.s("uid"), size: 29)
        Text(m.user(item.s("uid")).s("name")).fontWeight(.medium)
        Spacer()
        Text("\(selected.unicodeScalars.count) / 500").monospacedDigit()
          .foregroundStyle(selected.unicodeScalars.count > 500 ? Color.danger : .muted)
      }
      Text("Выделите фрагмент. Двойной щелчок выделяет слово.")
        .font(.system(size: 13)).foregroundStyle(Color.muted)
      SelectableQuote(source: item.preview, selected: $selected)
        .frame(minHeight: 110, idealHeight: 220, maxHeight: 285)
        .padding(10).background(Color.surface, in: RoundedRectangle(cornerRadius: 12))
      if !selected.isEmpty {
        Text(selected).lineLimit(3).padding(.leading, 10).overlay(alignment: .leading) {
          Capsule().fill(m.accent).frame(width: 3)
        }
      }
      Button {
        guard validQuotation(selected) else { return }
        m.respond(item, quote: selected)
        m.modal = ""
        m.quoteSource = [:]
      } label: {
        Text("Цитировать").font(.system(size: 14, weight: .semibold))
          .foregroundStyle(validQuotation(selected) ? Color.onAccent : .muted)
          .frame(maxWidth: .infinity, minHeight: 39)
          .background(validQuotation(selected) ? m.accent : .surface, in: Capsule())
          .contentShape(Capsule())
      }.disabled(!validQuotation(selected)).keyboardShortcut(.defaultAction)
    }
  }
}

private struct SelectableQuote: NSViewRepresentable {
  let source: String
  @Binding var selected: String
  final class Coordinator: NSObject, NSTextViewDelegate {
    let selection: Binding<String>
    init(selection: Binding<String>) { self.selection = selection }
    func textViewDidChangeSelection(_ notification: Notification) {
      guard let view = notification.object as? NSTextView,
        let range = Range(view.selectedRange(), in: view.string)
      else { return }
      selection.wrappedValue = String(view.string[range])
    }
  }
  func makeCoordinator() -> Coordinator { Coordinator(selection: $selected) }
  func makeNSView(context: Context) -> NSScrollView {
    let scroll = NSTextView.scrollableTextView()
    guard let text = scroll.documentView as? NSTextView else { return scroll }
    scroll.drawsBackground = false
    scroll.borderType = .noBorder
    text.drawsBackground = false
    text.isEditable = false
    text.isSelectable = true
    text.isRichText = false
    text.font = .systemFont(ofSize: 15)
    text.textColor = .labelColor
    text.string = source
    text.delegate = context.coordinator
    return scroll
  }
  func updateNSView(_ scroll: NSScrollView, context: Context) {}
}
