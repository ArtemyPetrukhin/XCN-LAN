import SwiftUI

extension Model {
  func openMessagePin() {
    guard !inDiscussion, !saved, let mark = current["messagePin"] as? Obj, mark.seq > 0, canJump
    else { return }
    guard recording == nil else {
      hint("Сначала завершите запись")
      return
    }
    openMessage(mark.seq, source: .pin)
  }
  func showMessagePins() {
    guard !inDiscussion, !saved, state.i("searchAPI") > 0, let find = conversationSearch else {
      return
    }
    stopJump()
    find.clear()
    find.kind = "pinned"
    searchThread = true
  }
}

struct MessagePinBar: View {
  @EnvironmentObject var m: Model
  let mark: Obj
  var body: some View {
    let comment = mark.i("thread") > 0
    let label = comment ? "К закреплённому комментарию" : "К закреплённому сообщению"
    let preview = mark.s("preview").split(whereSeparator: \.isWhitespace).joined(separator: " ")
    HStack(spacing: 10) {
      Button {
        m.openMessagePin()
      } label: {
        HStack(spacing: 8) {
          Image(systemName: "pin.fill").foregroundStyle(m.accent)
          Text("Закреплено").fontWeight(.medium).fixedSize()
          if comment { Image(systemName: "bubble.left").foregroundStyle(m.accent) }
          Text(preview.isEmpty ? (comment ? "Комментарий" : "Сообщение") : preview)
            .foregroundStyle(Color.muted).lineLimit(1)
          Spacer(minLength: 0)
        }.frame(height: 40).contentShape(Rectangle())
      }.accessibilityLabel(label).accessibilityValue(preview).help(preview)
      Button {
        m.showMessagePins()
      } label: {
        HStack(spacing: 7) {
          Text(String(mark.i("count"))).monospacedDigit().font(.system(size: 12, weight: .medium))
            .padding(.horizontal, 6)
            .frame(minWidth: 20, minHeight: 20).background(
              m.accent.opacity(0.14), in: RoundedRectangle(cornerRadius: 7))
          Image(systemName: "list.bullet")
        }.frame(minHeight: 36).foregroundStyle(m.accent).contentShape(Rectangle())
      }.fixedSize().help("Все закреплённые сообщения").accessibilityLabel(
        "Все закреплённые сообщения"
      ).accessibilityValue(String(mark.i("count")))
    }
    .font(.system(size: 13)).padding(.horizontal, 18)
    .background(Color.sidebar).overlay(alignment: .bottom) { Color.divider.frame(height: 1) }
  }
}
