import SwiftUI

struct EditConflict: LocalizedError {
  let current: String
  var errorDescription: String? { "Сообщение уже изменили на другом устройстве" }
}

struct MessageEdit {
  var message: Obj = [:]
  var text = ""
  var request: UUID?
  var issue = ""
  var conflict: String?

  mutating func finish(_ failure: Error?, submitted: String, description: String) {
    request = nil
    if let conflict = failure as? EditConflict {
      self.conflict = conflict.current
    } else if failure != nil {
      issue = description
    } else if text == submitted {
      self = MessageEdit()
    } else {
      // Keep characters typed after Send. The next edit must compare with
      // the text actually acknowledged by the server.
      message["text"] = submitted.trimmingCharacters(in: .whitespacesAndNewlines)
    }
  }
}

extension Model {
  // A correction lives only in the current session. Keep a separate editor
  // for each room and thread so navigating doesn't discard pending text.
  var editor: MessageEdit {
    get { edits[draftKey] ?? MessageEdit() }
    set { edits[draftKey] = newValue.message.isEmpty ? nil : newValue }
  }
  var edit: Obj { editor.message }
  var editText: String {
    get { editor.text }
    set { editor.text = newValue }
  }
  var editingBusy: Bool { editor.request != nil }
  var editingCaption: Bool { !edit.s("file").isEmpty }
  var removingCaption: Bool {
    editingCaption && !edit.s("text").isEmpty && editText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  func saveEdit(useMine: Bool = false) {
    guard !editingBusy, !readOnly, edit.seq > 0 else { return }
    if editor.conflict != nil && !useMine {
      modal = "compareEdit"
      return
    }
    let submitted = editText
    let text = submitted.messageBody
    guard !text.isEmpty || removingCaption || (useMine && editingCaption) else { return }
    if text.unicodeScalars.count > messageLimit {
      editor.issue = "Сократите текст до 12 000 символов."
      return
    }
    if edit["tasks"] != nil && text.unicodeScalars.count > 120 {
      editor.issue = "Сократите заголовок до 120 символов."
      return
    }
    let id = UUID()
    let destination = draftKey
    let base = editor.conflict ?? edit.s("text")
    let origin = state.s("device")
    let payload: Obj = ["room": room, "seq": edit.seq, "text": text, "baseText": base]
    editor.request = id
    editor.issue = ""
    editor.message["text"] = base
    editor.conflict = nil
    Task {
      guard state.s("device") == origin else { return }
      var failure: Error?
      do { _ = try await api("edit", payload) } catch { failure = error }
      guard state.s("device") == origin else { return }
      if failure == nil || failure is EditConflict { sync() }
      let detail = failure.map { describe($0) } ?? ""
      guard var current = edits[destination], current.request == id else { return }
      current.finish(failure, submitted: submitted, description: detail)
      edits[destination] = current.message.isEmpty ? nil : current
      if draftKey == destination { composerFocus += 1 }
    }
  }
}

// Work in extended grapheme clusters until the final NSTextView range.
// Extend a partial-word match so changing a date never highlights half a word.
func changedTextRange(_ text: String, comparedTo other: String) -> NSRange {
  let a = Array(text), b = Array(other), limit = min(a.count, b.count)
  var first = 0, tail = 0
  while first < limit && a[first] == b[first] { first += 1 }
  while first + tail < limit && a[a.count - tail - 1] == b[b.count - tail - 1] { tail += 1 }
  func insideWord(_ chars: [Character], _ i: Int) -> Bool {
    guard i > 0 && i < chars.count else { return false }
    func member(_ c: Character) -> Bool { c.isLetter || c.isNumber || c == "_" }
    return member(chars[i - 1]) && member(chars[i])
  }
  while first > 0 && (insideWord(a, first) || insideWord(b, first)) { first -= 1 }
  while tail > 0 && (insideWord(a, a.count - tail) || insideWord(b, b.count - tail)) { tail -= 1 }
  let lower = text.index(text.startIndex, offsetBy: first)
  let upper = text.index(text.endIndex, offsetBy: -tail)
  return NSRange(lower..<upper, in: text)
}

private struct EditVersion: NSViewRepresentable {
  let value, other: String
  let highlight: NSColor

  func makeNSView(context: Context) -> NSScrollView {
    let scroll = NSTextView.scrollableTextView()
    scroll.drawsBackground = false
    scroll.borderType = .noBorder
    guard let view = scroll.documentView as? NSTextView else { return scroll }
    view.drawsBackground = false
    view.isEditable = false
    view.isSelectable = true
    view.textContainer?.lineFragmentPadding = 0
    return scroll
  }

  func updateNSView(_ scroll: NSScrollView, context: Context) {
    guard let view = scroll.documentView as? NSTextView else { return }
    let source = value.isEmpty ? "Без подписи" : value
    guard view.string != source else { return }
    let full = NSMutableAttributedString(string: source, attributes: [
      .font: NSFont.systemFont(ofSize: 15), .foregroundColor: NSColor.labelColor,
    ])
    let range = changedTextRange(value, comparedTo: other)
    if !value.isEmpty && range.length > 0 && range.length < full.length {
      full.addAttributes([.backgroundColor: highlight.withAlphaComponent(0.32),
                          .font: NSFont.systemFont(ofSize: 15, weight: .semibold)], range: range)
    }
    view.textStorage?.setAttributedString(full)
    DispatchQueue.main.async { [weak view] in
      guard let view, view.string == source else { return }
      view.scrollRangeToVisible(NSRange(location: range.location, length: min(1,range.length)))
    }
  }

  func sizeThatFits(_ proposal: ProposedViewSize, nsView: NSScrollView, context: Context) -> CGSize? {
    guard let width = proposal.width, width.isFinite, width > 0,
          let text = (nsView.documentView as? NSTextView)?.attributedString() else { return nil }
    let rect = text.boundingRect(with: CGSize(width: width, height: 104),
                                 options: [.usesLineFragmentOrigin, .usesFontLeading])
    return CGSize(width: width, height: min(104, max(21, ceil(rect.height) + 3)))
  }
}

struct EditComparison: View {
  @EnvironmentObject var m: Model
  private var mine: String { m.editText.trimmingCharacters(in: .whitespacesAndNewlines) }

  private func variant(_ title: String, _ text: String, _ other: String, own: Bool = false) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.muted)
      EditVersion(value: text, other: other, highlight: own ? NSColor(m.accent) : .systemOrange)
        .frame(maxWidth: .infinity).padding(12)
        .background(own ? m.accent.opacity(0.12) : Color.surface, in: RoundedRectangle(cornerRadius: 12))
    }
  }

  var body: some View {
    if let current = m.editor.conflict {
      Text("Во время правки текст изменился на другом устройстве. Выберите, какой вариант останется в чате.")
        .foregroundStyle(Color.muted).font(.system(size: 14)).fixedSize(horizontal: false, vertical: true)
      variant("Сейчас в чате", current, mine)
      variant("Ваш вариант", mine, current, own: true)
      Big(m.editingCaption && mine.isEmpty ? "Убрать подпись" : "Сохранить мой вариант") {
        m.modal = ""
        m.saveEdit(useMine: true)
      }.disabled(!m.editingCaption && mine.isEmpty)
      Big("Оставить как в чате", true) {
        m.modal = ""
        m.cancelAction()
      }
    }
  }
}

struct ActionPreview: View {
  @EnvironmentObject var m: Model
  var editing: Bool { m.edit.seq > 0 }
  var title: String {
    if m.editingBusy { return "Сохраняем…" }
    if m.editor.conflict != nil { return "Две версии" }
    if !m.editor.issue.isEmpty { return "Правка не сохранена" }
    if m.editingCaption { return m.removingCaption ? "Убрать подпись" : m.edit.editLabel }
    if editing { return m.edit["tasks"] != nil ? "Изменить название списка" : "Редактирование" }
    return (m.quoteText.isEmpty ? "Ответ · " : "Цитата · ") + m.user(m.reply.s("uid")).s("name")
  }
  var detail: String {
    if m.editor.conflict != nil { return "В чате уже другой текст" }
    if !m.editor.issue.isEmpty { return m.editor.issue }
    if editing { return m.edit.preview }
    return m.quoteText.isEmpty ? m.reply.preview : m.quoteText
  }
  var body: some View {
    HStack {
      Image(systemName: editing ? "pencil" : "arrowshape.turn.up.left").foregroundStyle(m.accent)
      VStack(alignment: .leading, spacing: 2) {
        Text(title).font(.system(size: 13, weight: .semibold))
          .foregroundStyle(m.editor.issue.isEmpty ? m.accent : Color.danger)
        Text(detail).lineLimit(2).font(.system(size: 13)).foregroundStyle(Color.muted)
      }
      Spacer()
      if m.editor.conflict != nil {
        Button("Сравнить") { m.modal = "compareEdit" }
          .font(.system(size: 14, weight: .medium)).foregroundStyle(m.accent)
      }
      if !m.editor.issue.isEmpty && !m.editText.isEmpty {
        Icon("doc.on.doc", "Скопировать правку") {
          copyText(m.editText)
          m.hint("Правка скопирована")
        }
      }
      Icon("xmark", "Отмена  Esc") { m.cancelAction() }.disabled(m.editingBusy)
    }.padding(.horizontal, 10).padding(.vertical, 6)
      .background(Color.surface, in: RoundedRectangle(cornerRadius: 11))
  }
}
