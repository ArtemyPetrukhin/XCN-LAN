import SwiftUI

extension Model {
  var pendingHere: [Obj] {
    let selected = saved && !collection.isEmpty ? collectionKeys[collection] : nil
    return queue.filter { item in
      guard item.s("room") == room && item.i("thread") == discussion.seq else { return false }
      if !saved || collection.isEmpty { return true }
      if let key = item["collectionKey"] as? String { return key == selected }
      return item.s("collection") == collection
    }
  }
  func discardSend(_ cid: String, manual: Bool = false) {
    guard let i = queue.firstIndex(where: { $0.s("cid") == cid }) else { return }
    var item = queue.remove(at: i)
    let ticket = item.s("uploadTicket")
    let cancel = manual && !ticket.isEmpty && state.i("uploadAPI") >= 1
    if cancel { uploadCancellations.insert(ticket) }
    if !persist() && manual {
      if cancel { uploadCancellations.remove(ticket) }
      // Even if the disk is full, an item the user tried to cancel must
      // never re-enter automatic delivery in this session.
      item["error"] = "Отправка остановлена. Повторите удаление до закрытия приложения."
      queue.insert(item, at: i)
      hint("Не удалось убрать сообщение из очереди. Проверьте свободное место на Mac.")
    } else if cancel { resumeCleanup() }
  }
  func canReturnText(_ x: Obj) -> Bool {
    guard !readOnly, transferHere == nil, recording == nil, edit.seq == 0, reply.seq == 0,
      (drafts[draftKey] ?? "").isEmpty, x.s("room") == room, x.i("thread") == discussion.seq,
      !x.s("error").isEmpty else { return false }
    if !x.s("localText").isEmpty { return true }
    return !x.s("text").isEmpty && x.s("file").isEmpty
      && x.s("sticker").isEmpty && x["design"] == nil && x["tasks"] == nil
      && x["options"] == nil && !x.b("rain") && !x.b("silent")
      && x.i("reply") == 0 && x.s("collection").isEmpty
  }
  @discardableResult func returnText(_ cid: String) -> Bool {
    guard let i = queue.firstIndex(where: { $0.s("cid") == cid }), canReturnText(queue[i])
    else { return false }
    let item = queue.remove(at: i)
    let ticket = item.s("uploadTicket")
    let cancel = !ticket.isEmpty && state.i("uploadAPI") >= 1
    if cancel { uploadCancellations.insert(ticket) }
    drafts[draftKey] = item["localText"] as? String ?? item.s("text")
    guard persist() else {
      if cancel { uploadCancellations.remove(ticket) }
      drafts.removeValue(forKey: draftKey)
      queue.insert(item, at: i)
      return false
    }
    if cancel { resumeCleanup() }
    composerFocus += 1
    return true
  }
}

struct PendingMessage: View {
  @EnvironmentObject var m: Model
  let item: Obj
  var overview = false
  @State private var details = false
  private var cid: String { item.s("cid") }
  private var error: String { item.s("error") }
  private var waiting: Bool { !error.isEmpty || m.status != "В сети" }
  private var destination: String {
    let room = m.chat(item.s("room"))
    let title = room.isEmpty ? "Чат недоступен" : room.id == m.me ? "Избранное" : m.title(room)
    return title + (item.i("thread") > 0 ? " · Комментарий" : "")
  }
  private var status: String {
    if !error.isEmpty { return "Не отправлено" }
    return waiting ? "В очереди" : "Отправляется…"
  }
  private var summary: String {
    if !item.s("file").isEmpty {
      let filename = item.s("filename").isEmpty ? "Вложение" : item.s("filename")
      return item.s("text").isEmpty ? filename : filename + " · " + item.s("text")
    }
    if item["design"] != nil { return "Оформление чата" }
    if item["options"] != nil { return "Опрос · " + item.s("text") }
    if item["tasks"] != nil { return "Список дел · " + item.s("text") }
    if !item.s("sticker").isEmpty && item.preview.isEmpty { return "Стикер" }
    return item.preview
  }
  @ViewBuilder private var actions: some View {
    if waiting && !m.chat(item.s("room")).isEmpty {
      Button {
        details = false
        m.retrySend(cid)
      } label: { Label("Повторить отправку", systemImage: "arrow.clockwise") }
        .foregroundStyle(m.accent)
    }
    if m.canReturnText(item) {
      Button {
        details = false
        m.returnText(cid)
      } label: { Label("Вернуть в черновик", systemImage: "pencil.line") }
    }
    if (!item.s("text").isEmpty || !item.s("localText").isEmpty) && item.s("sticker").isEmpty {
      Button {
        details = false
        copyText(item["localText"] as? String ?? item.s("text"))
      } label: { Label("Копировать текст", systemImage: "doc.on.doc") }
    }
    if waiting {
      Button(role: .destructive) {
        details = false
        m.discardSend(cid, manual: true)
      } label: { Label("Убрать из очереди", systemImage: "trash") }
        .foregroundStyle(Color.danger)
    }
  }
  private var explanation: String {
    if !error.isEmpty { return error }
    if waiting { return "Отправим автоматически, когда появится связь." }
    return "Ждём подтверждения от сервера."
  }
  var body: some View {
    let note = !overview && item.s("room") == m.me
    let wide = overview || note
    let shape = RoundedRectangle(cornerRadius: note ? 15 : CGFloat(m.activeDesign.corners), style: .continuous)
    Button {
      details = true
    } label: {
      VStack(alignment: .leading, spacing: 4) {
        if overview {
          Text(destination).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.muted)
        }
        HStack(spacing: 6) {
          if !item.s("file").isEmpty { Image(systemName: "paperclip") }
          Text(summary).font(m.activeDesign.type(m.fontSize)).lineLimit(2)
        }.foregroundStyle(Color.text)
        HStack(spacing: 4) {
          Image(systemName: error.isEmpty ? "clock" : "exclamationmark.circle")
          Text(status)
          if note {
            Spacer(minLength: 4)
            Text("Действия").foregroundStyle(Color.muted)
            Image(systemName: "chevron.right").foregroundStyle(Color.muted)
          }
        }.font(.system(size: 12, weight: .medium))
          .foregroundStyle(error.isEmpty ? Color.muted : Color.danger)
        if !error.isEmpty {
          Text(error).font(.system(size: 12)).foregroundStyle(Color.muted).lineLimit(2)
        }
        if m.cacheWriteFailed {
          Text("Не сохранено на Mac").font(.caption).foregroundStyle(Color.danger)
        }
      }.multilineTextAlignment(.leading)
        .frame(maxWidth: wide ? .infinity : nil, alignment: .leading)
        .padding(.horizontal, 13).padding(.vertical, 9)
        .background(note ? Color.sidebar : overview ? Color.surface : Color.outgoing, in: shape)
        .overlay(shape.stroke(error.isEmpty ? Color.divider : Color.danger.opacity(0.38)))
    }.buttonStyle(.plain)
      .help("Действия с сообщением")
      .contextMenu { actions }
      .popover(isPresented: $details) {
        VStack(alignment: .leading, spacing: 12) {
          Text(status).font(.title3.weight(.semibold))
          ScrollView {
            Text(summary).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
          }.frame(maxHeight: 88).fixedSize(horizontal: false, vertical: true)
          Text(explanation).font(.callout).foregroundStyle(Color.muted)
          Divider()
          actions
        }.buttonStyle(.plain).padding(18).frame(width: 314, alignment: .leading)
      }
      .frame(maxWidth: wide ? .infinity : 490, alignment: .trailing)
      .frame(maxWidth: .infinity, alignment: .trailing)
      .padding(.top, overview ? 0 : 8)
  }
}
