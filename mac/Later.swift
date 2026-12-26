import SwiftUI

// A derived filter, never written to the account's custom folder settings.
let laterTabID = ":later"

extension Dictionary where Key == String, Value == Any {
  var laterMark: Obj { obj("later") }
  var needsAttention: Bool { i("unread") > 0 || self["later"] != nil }
}

extension Model {
  var chatTabs: [Obj] {
    var tabs = folders
    if state.i("laterAPI") > 0 && rooms.contains(where: { !$0.b("archive") && $0["later"] != nil })
    {
      tabs.insert(["id": laterTabID, "title": "Позже"], at: min(1, tabs.count))
    }
    return tabs
  }

  func laterPreview(_ r: Obj) -> String {
    let mark = r.laterMark
    let name = mark.s("uid") == me ? "Вы" : user(mark.s("uid")).s("name")
    let text = mark.s("preview").split(whereSeparator: \.isWhitespace).joined(separator: " ")
    let fallback = mark.i("thread") == 0 ? "Сообщение" : "Комментарий"
    return [name, text.isEmpty ? fallback : text].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  func setLater(_ r: Obj, seq: Int) async throws {
    guard state.i("laterAPI") > 0, !r.isEmpty, r.s("kind") != "saved", seq >= 0 else {
      throw Problem("Чат недоступен")
    }
    guard connected else { throw Problem("Нет связи. Попробуйте после подключения") }
    defer { sync() }
    let device = state.s("device")
    let space = cache
    let request: Obj = ["room": r.id, "seq": seq, "version": r.s("laterVersion")]
    do {
      _ = try await api("later", request)
    } catch let error as URLError where [.networkConnectionLost, .timedOut].contains(error.code) {
      try Task.checkCancellation()
      guard connected, device == state.s("device"), space == cache, !chat(r.id).isEmpty
      else { throw error }
      _ = try await api("later", request)
    }
  }
  func changeLater(_ r: Obj, seq: Int) {
    menuSeq = 0
    let actor = me
    let space = cache
    Task {
      do { try await setLater(r, seq: seq) } catch is CancellationError {} catch {
        if me == actor && cache == space { hint(describe(error)) }
      }
    }
  }
  func openLater(_ r: Obj) {
    guard let mark = chat(r.id)["later"] as? Obj, mark.seq > 0, canJump else { return }
    guard recording == nil else {
      hint("Сначала завершите запись")
      return
    }
    if room != r.id || inDiscussion || searchThread { show(r.id) }
    openMessage(mark.seq, source: .later)
  }
}

struct LaterBar: View {
  @EnvironmentObject var m: Model
  let room: Obj
  var body: some View {
    let thread = room.laterMark.i("thread") > 0
    let title = thread ? "К отмеченному комментарию" : "К отмеченному сообщению"
    HStack(spacing: 10) {
      Button {
        m.openLater(room)
      } label: {
        HStack(spacing: 8) {
          Image(systemName: "flag.fill").foregroundStyle(m.accent)
          Text("Позже").fontWeight(.medium).fixedSize()
          if thread { Image(systemName: "bubble.left").foregroundStyle(m.accent) }
          Text(m.laterPreview(room)).foregroundStyle(Color.muted).lineLimit(1)
          Spacer(minLength: 0)
        }.font(.system(size: 13)).frame(height: 40).contentShape(Rectangle())
      }.help(title).accessibilityLabel(title).accessibilityValue(m.laterPreview(room))
      Icon("xmark", "Снять личную отметку") { m.changeLater(room, seq: 0) }.foregroundStyle(
        Color.muted)
    }.padding(.leading, 20).padding(.trailing, 10)
      .background(Color.sidebar).overlay(alignment: .bottom) { Color.divider.frame(height: 1) }
  }
}
