import SwiftUI

let messageLimit = 12_000

extension String {
  // Match the server's Unicode White_Space trimming and scalar limit.
  // A grapheme may contain several scalars, including combining marks.
  var messageBody: String {
    var scalars = unicodeScalars[...]
    while scalars.first?.properties.isWhitespace == true { scalars.removeFirst() }
    while scalars.last?.properties.isWhitespace == true { scalars.removeLast() }
    return String(scalars)
  }
}

extension Model {
  func sendTextDocument() {
    guard !readOnly, edit.seq == 0, transferHere == nil, recording == nil,
      let text = drafts[draftKey], text.messageBody.unicodeScalars.count > messageLimit
    else { return }
    guard text.utf8.count <= 50 * 1024 * 1024 else {
      hint("Максимальный размер файла — 50 МБ")
      return
    }
    let date = DateFormatter()
    date.locale = Locale(identifier: "en_US_POSIX")
    date.dateFormat = "dd.MM.yyyy HH-mm-ss"
    let item = UploadSelection(
      source: .text(text), name: "Текст " + date.string(from: Date()) + ".txt", model: self)
    documentTickets[draftKey] = item.ticket
    beginUpload(item)
  }
}

struct MessageLengthBar: View {
  @EnvironmentObject var m: Model
  let count: Int
  let limit: Int
  var over: Bool { count > limit }

  func format(_ n: Int) -> String {
    n.formatted(.number.locale(Locale(identifier: "ru_RU")))
  }
  var body: some View {
    if count >= limit - min(1000, limit / 6) {
      HStack(spacing: 10) {
        if !over { Spacer() }
        HStack(spacing: 12) {
          Text(format(count) + " / " + format(limit)).monospacedDigit()
            .foregroundStyle(over ? Color.danger : Color.muted)
          if over {
            Text(m.edit.seq > 0 ? "Сократите текст" : "Текст длиннее лимита")
              .foregroundStyle(Color.muted)
            Spacer()
            Group {
              if m.edit.seq > 0 {
                Button {
                  copyText(m.editText)
                } label: {
                  Label("Скопировать", systemImage: "doc.on.doc")
                }
              } else {
                Button {
                  m.sendTextDocument()
                } label: {
                  Label("Отправить .txt", systemImage: "doc.text")
                }.help("Отправить весь текст файлом")
              }
            }.buttonStyle(.plain).foregroundStyle(m.accent).fontWeight(.semibold)
          }
        }.font(.system(size: 13)).padding(.horizontal, 12).padding(.vertical, over ? 10 : 5)
          .background(Color.surface, in: RoundedRectangle(cornerRadius: 13))
      }
    }
  }
}
