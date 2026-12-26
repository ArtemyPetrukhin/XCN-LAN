import SwiftUI

extension Model {
  var splitReads: Bool { state.i("discussionAPI") >= 1 && current["discussions"] != nil }

  func threadCursor(_ root: Int, key: String) -> Int {
    let entries = current.obj("discussions")
    return max(entries.obj("0").i(key), entries.obj(String(root)).i(key))
  }

  var readThrough: Int {
    inDiscussion && splitReads ? threadCursor(discussion.seq, key: "seen") : current.i("seen")
  }

  var pendingThreads: [Obj] {
    current.obj("discussions").values.compactMap { entry in
      guard let mark = entry as? Obj, mark.i("count") > 0, mark.i("first") > 0 else {
        return nil
      }
      return mark
    }
  }

  func openPending(mention: Bool) {
    guard !inDiscussion, !saved, splitReads, canJump else { return }
    let key = mention ? "mention" : "first"
    if let first = pendingThreads.map({ $0.i(key) }).filter({ $0 > 0 }).min() {
      openMessage(first, source: .pending)
    }
  }
}

private func threadCount(_ n: Int) -> String {
  switch (n % 100, n % 10) {
  case (11...14, _): return "\(n) веток"
  case (_, 1): return "\(n) ветка"
  case (_, 2...4): return "\(n) ветки"
  default: return "\(n) веток"
  }
}

struct ThreadInbox: View {
  @EnvironmentObject var m: Model
  var body: some View {
    let pending = m.pendingThreads
    let count = pending.reduce(0) { $0 + $1.i("count") }
    let mentions = pending.reduce(0) { $0 + $1.i("mentions") }
    if count > 0 {
      HStack(spacing: 12) {
        Button {
          m.openPending(mention: false)
        } label: {
          HStack(spacing: 9) {
            Image(systemName: "bubble.left.and.bubble.right.fill").foregroundStyle(m.accent)
            Text("Комментарии")
            Text(String(count)).monospacedDigit().foregroundStyle(m.accent)
              .padding(.horizontal, 7).padding(.vertical, 3)
              .background(m.accent.opacity(0.13), in: Capsule())
            Text(threadCount(pending.count)).fontWeight(.regular).foregroundStyle(Color.muted)
              .lineLimit(1)
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").foregroundStyle(Color.muted).font(.caption)
          }.frame(height: 40).contentShape(Rectangle())
        }
        .help("Перейти к первому непрочитанному комментарию")
        .accessibilityLabel("Новые комментарии, \(count), \(threadCount(pending.count))")
        if mentions > 0 {
          Button {
            m.openPending(mention: true)
          } label: {
            HStack(spacing: 5) {
              Image(systemName: "at")
              Text(String(mentions)).monospacedDigit()
              Image(systemName: "chevron.right").font(.caption2)
            }.padding(.horizontal, 10).frame(height: 27).foregroundStyle(m.accent)
              .background(m.accent.opacity(0.13), in: Capsule()).contentShape(Capsule())
          }
          .help("К первому упоминанию в ветке")
          .accessibilityLabel("Упоминания в ветках, \(mentions)")
        }
      }.font(.system(size: 13, weight: .semibold)).buttonStyle(.plain)
        .padding(.horizontal, 18).background(Color.sidebar)
    }
  }
}
