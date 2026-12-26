import SwiftUI

extension Model {
  var pendingMain: Bool {
    !saved && !inDiscussion && current.i("firstUnread") > 0 && current.i("lastUnread") > 0
  }

  func openFirstMain(mention: Bool) {
    guard pendingMain, canJump else { return }
    openMessage(current.i(mention ? "firstMention" : "firstUnread"), source: .pending)
  }

  func markTimelineRead() {
    guard pendingMain else { return }
    guard connected else {
      hint("Нет связи. Попробуйте после подключения")
      return
    }
    action("ack", ["room": room, "seq": current.i("lastUnread"), "read": true])
  }

  // An extra context-only root can have a gap after it. Wait for a new
  // candidate from the server before crossing any such history boundary.
  private func visibleMainEnd() -> Int {
    guard pendingMain, connected, readingWindowActive, modal.isEmpty, !searchThread,
      jump == nil, conversationSearch?.request == nil
    else { return 0 }
    let first = current.i("firstUnread")
    let visible = visibleMain
    guard visible.contains(first) else { return 0 }
    var end = 0
    for message in timeline where message.seq >= first {
      guard visible.contains(message.seq) else { break }
      end = message.seq
      if message.b("contextOnly") { break }
    }
    return end
  }

  func checkReadRange() {
    guard pendingMain, jump == nil, visibleMain.contains(current.i("firstUnread")) else {
      return
    }
    mainReadCheck?.cancel()
    let id = discussion.session
    let location = room
    let account = me
    mainReadCheck = Task {
      for delay in [140, 400, 800, 1600] {
        do {
          try await Task.sleep(for: .milliseconds(delay))
          guard id == discussion.session, location == room, account == me else { return }
          let last = visibleMainEnd()
          guard last > readThrough else { return }
          _ = try await api("ack", ["room": location, "seq": last, "read": true])
          sync()
          return
        } catch is URLError {
          continue
        } catch {
          return
        }
      }
    }
  }
}

struct MainInbox: View {
  @EnvironmentObject var m: Model
  @State private var ready = false
  var body: some View {
    let count = m.current.i("unreadMain")
    let mentions = m.current.i("mentionsMain")
    HStack(spacing: 12) {
      if ready {
        Button {
          m.openFirstMain(mention: false)
        } label: {
          HStack(spacing: 9) {
            Image(systemName: "arrow.up").foregroundStyle(m.accent)
            Text("Пропущено")
            Text(String(count)).monospacedDigit().foregroundStyle(m.accent)
              .padding(.horizontal, 7).padding(.vertical, 3)
              .background(m.accent.opacity(0.13), in: Capsule())
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.caption).foregroundStyle(Color.muted)
          }.frame(height: 40).contentShape(Rectangle())
        }
        .help("К первому непрочитанному сообщению")
        .accessibilityLabel("К первому непрочитанному сообщению, всего \(count)")
        if mentions > 0 {
          Button {
            m.openFirstMain(mention: true)
          } label: {
            HStack(spacing: 5) {
              Image(systemName: "at")
              Text(String(mentions)).monospacedDigit()
              Image(systemName: "chevron.right").font(.caption2)
            }.padding(.horizontal, 10).frame(height: 27).foregroundStyle(m.accent)
              .background(m.accent.opacity(0.13), in: Capsule()).contentShape(Capsule())
          }.help("К первому упоминанию в чате")
            .accessibilityLabel("Упоминания в чате, \(mentions)")
        }
        Icon("checkmark.circle", "Отметить ленту прочитанной") { m.markTimelineRead() }
      }
    }
    .buttonStyle(.plain).font(.system(size: 13, weight: .semibold))
    .padding(.horizontal, 18).background(Color.sidebar)
    .task {
      try? await Task.sleep(for: .milliseconds(330))
      if !Task.isCancelled { ready = true }
    }
  }
}
