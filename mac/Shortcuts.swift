import SwiftUI

struct ChatKey {
  let code: UInt16, title: String, key: String, modifiers: NSEvent.ModifierFlags
  init(
    _ code: UInt16, _ title: String, _ key: String, _ modifiers: NSEvent.ModifierFlags = .command
  ) {
    self.code = code
    self.title = title
    self.key = key
    self.modifiers = modifiers
  }
  var shortcut: String {
    (modifiers.contains(.shift) ? "⇧" : "") + (modifiers.contains(.option) ? "⌥" : "")
      + (modifiers.contains(.command) ? "⌘" : "") + key.uppercased()
  }
}

let shortcuts = [
  ChatKey(45, "Новая группа", "n", [.command, .shift]),
  ChatKey(3, "Найти в чате", "f"),
  ChatKey(5, "Результат старше", "g"),
  ChatKey(5, "Результат новее", "g", [.command, .shift]),
  ChatKey(15, "Ответить", "r"),
  ChatKey(3, "Переслать сообщение", "f", [.command, .shift]),
  ChatKey(14, "Изменить сообщение", "e"),
  ChatKey(32, "Прикрепить файл…", "u"),
  ChatKey(35, "Новый опрос", "p", [.command, .shift]),
  ChatKey(37, "Список дел", "l", [.command, .shift]),
  ChatKey(1, "Избранное", "s", [.command, .shift]),
  ChatKey(44, "Сочетания клавиш", "/"),
]
extension Dictionary where Key == String, Value == Any {
  var editable: Bool {
    self["design"] == nil && s("sticker").isEmpty && (!s("text").isEmpty || !s("file").isEmpty)
      && self["options"] == nil && !b("deleted") && !b("frozen")
  }
  var editLabel: String {
    if !s("file").isEmpty { return s("text").isEmpty ? "Добавить подпись" : "Изменить подпись" }
    return self["tasks"] == nil ? "Изменить" : "Изменить название"
  }
}
extension App {
  @objc func shortcut(_ sender: NSMenuItem) {
    front()
    _ = handle(UInt16(sender.tag), sender.keyEquivalentModifierMask)
  }
  func handle(_ code: UInt16, _ mods: NSEvent.ModifierFlags) -> Bool {
    guard m.page == "chat" else { return false }
    if code == 53 {
      if m.recording != nil {
        m.cancelVoice()
      } else if m.menuSeq != 0 {
        m.menuSeq = 0
      } else if !m.modal.isEmpty {
        m.modal = ""
      } else if m.jump != nil {
        m.backFromMessage()
      } else if m.searchThread {
        m.searchThread = false
        m.composerFocus += 1
      } else if !m.search.isEmpty || m.finding {
        m.search = ""
        m.finding = false
        window.makeFirstResponder(nil)
        m.composerFocus += 1
      } else if m.edit.seq > 0 || m.reply.seq > 0 {
        if !m.editingBusy { m.cancelAction() }
      } else if m.inDiscussion {
        m.closeDiscussion()
      } else if m.tab != 0 {
        m.navigate(0)
      } else if !m.room.isEmpty {
        m.show("")
      } else {
        return false
      }
      return true
    }
    if m.modal == "calendar", mods.intersection([.command, .control, .option, .shift]).isEmpty,
      let calendar = m.dateBrowser { return calendar.handle(code, in: m) }
    guard m.modal.isEmpty else { return false }
    if code == 109 && mods == .shift && !m.room.isEmpty {
      m.menuSeq = m.hoveredSeq != 0 ? m.hoveredSeq : (m.timeline.last(where: {!$0.b("deleted")})?.seq ?? 0)
      return m.menuSeq != 0
    }
    if mods == .command {
      switch code {
      case 40:
        search()
        return true
      case 45:
        newChat()
        return true
      case 43:
        prefs()
        return true
      case 44:
        m.modal = "keys"
        return true
      default: break
      }
      if let index = [18, 19, 20, 21, 23, 22, 26, 28, 25].firstIndex(of: Int(code)), m.tab == 0 {
        let list = m.visible
        if index < list.count { m.show(list[index].id) }
        return true
      }
    }
    if (code == 36 || code == 76), mods == [.command, .option] {
      if let input = window.firstResponder as? NSTextView, input.hasMarkedText() { return false }
      m.showScheduled()
      return true
    }
    if mods == [.command, .shift] {
      switch code {
      case 45:
        m.modal = "group"
        return true
      case 1:
        m.navigate(1)
        return true
      case 3 where !m.room.isEmpty && m.state.i("forwardAPI") > 0 && m.recording == nil:
        let hover = m.menuSeq != 0 ? m.menuSeq : m.hoveredSeq
        let match = m.jump?.highlight ?? (m.searchThread ? m.conversationSearch?.selected : nil) ?? 0
        let seq = hover > 0 ? hover : match
        let shown = m.forwardOptions.filter { !$0.b("deleted") }
        let item = seq > 0 ? shown.first { $0.seq == seq } : shown.max { $0.seq < $1.seq }
        if let item { m.beginForward([item]) }
        return true
      case 35 where !m.room.isEmpty && !m.readOnly:
        m.modal = "poll"
        return true
      case 37 where !m.room.isEmpty && !m.saved && !m.readOnly:
        m.modal = "tasks"
        return true
      default: break
      }
    }
    if mods.isEmpty, (code == 126 || code == 125), m.tab == 0, m.finding,
      let global = m.globalSearch, !global.hits.isEmpty {
      global.step(code == 126 ? -1 : 1, in: m)
      return true
    }
    if mods == .option && (code == 126 || code == 125) && m.tab == 0 {
      let list = m.visible
      guard !list.isEmpty else { return false }
      let i = list.firstIndex { $0.id == m.room } ?? (code == 126 ? 0 : -1)
      m.show(list[(i + (code == 126 ? -1 : 1) + list.count) % list.count].id)
      return true
    }
    guard !m.room.isEmpty else { return false }
    if mods == .command && code == 3 {
      m.stopJump()
      if m.searchThread { m.conversationSearch?.focus += 1 }
      m.searchThread = true
      return true
    }
    if code == 5, m.jump == nil, mods == .command || mods == [.command, .shift],
      let find = m.conversationSearch, find.request != nil {
      find.step(mods.contains(.shift) ? -1 : 1, in: m)
      return true
    }
    guard !m.readOnly else { return false }
    if mods == .command && code == 32 {
      m.pickAttachments()
      return true
    }
    let up =
      code == 126 && mods.isEmpty && m.writing && m.reply.isEmpty && m.edit.isEmpty
      && (m.drafts[m.draftKey] ?? "").isEmpty
    if up || (mods == .command && (code == 14 || code == 15)) {
      let edit = code != 15
      let target = m.menuSeq != 0 ? m.menuSeq : m.hoveredSeq
      let options = m.timeline.filter { !$0.b("deleted") && (!edit || ($0.s("uid") == m.me && $0.editable)) }
      let hovered = up || target == 0 ? nil : options.first { $0.seq == target }
      if let item = hovered ?? options.last { m.respond(item, editMode: edit) }
      return true
    }
    if m.writing && (code == 36 || code == 76)
      && (mods.isEmpty || mods == .command || mods == [.command, .shift])
    {
      if let input = window.firstResponder as? NSTextView, input.hasMarkedText() { return false }
      m.send(mods.contains(.shift) ? ["silent": true] : [:])
      return true
    }
    return false
  }
}
struct KeyGuide: View {
  var body: some View {
    let rows =
      [("Поиск по чатам и людям", "⌘K"), ("Личный чат", "⌘N")]
      + shortcuts.dropLast().map { ($0.title, $0.shortcut) }
      + [
        ("Чат по номеру", "⌘1…9"), ("Предыдущий или следующий чат", "⌥↑  ⌥↓"),
        ("Последнее своё сообщение", "↑"), ("Новая строка", "⇧↩"), ("Отправить без звука", "⇧⌘↩"),
        ("Отправить позже", "⌥⌘↩"), ("Отмена или назад", "Esc"), ("Оформление", "⌘,"), ("Сочетания клавиш", "⌘/"),
      ]
    ScrollView {
      VStack(spacing: 3) {
        ForEach(rows.indices, id: \.self) { i in
          HStack {
            Text(rows[i].0)
            Spacer()
            Text(rows[i].1).font(.system(size: 13, weight: .medium, design: .rounded))
              .padding(.vertical, 4).padding(.horizontal, 8).background(
                Color.surface, in: RoundedRectangle(cornerRadius: 6))
          }.frame(height: 32)
        }
      }
      Text(
        "Наведите указатель на сообщение для ответа или правки. Стрелка вверх работает в пустом поле ввода."
      ).foregroundStyle(Color.muted).font(.system(size: 12)).padding(.top, 8)
    }.frame(maxHeight: 580)
  }
}
