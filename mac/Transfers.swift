import SwiftUI

// Capture the destination at selection time. A retry must never follow the
// user into another room or inherit a different reply, thread or collection.
struct UploadSelection {
  var ticket = UUID().uuidString
  enum Source {
    case file(URL, temporary: Bool)
    case text(String)
  }
  var source: Source
  var name: String
  let endpoint: String, device: String, sender: String, room: String, key: String
  let collection: String
  var context: Obj
  var batchSize = 1
  var remainder: [URL] = []
  var displayName: String {
    batchSize > 1 ? String(batchSize - remainder.count) + " из " + String(batchSize) + " · " + name : name
  }
  // Publish the remaining files in the captured destination. A skipped
  // first item passes its caption, reply and draft ticket on to the next.
  func nextFile(skipped: Bool = false) -> UploadSelection? {
    guard let url = remainder.first else { return nil }
    var next = self
    next.ticket = UUID().uuidString
    next.source = .file(url, temporary: false)
    next.name = url.lastPathComponent
    next.remainder.removeFirst()
    next.issue = ""
    if !skipped {
      for field in ["text", "reply", "quoteText"] { next.context.removeValue(forKey: field) }
    }
    return next
  }
  var issue = ""

  @MainActor init(_ url: URL, model: Model, temporaryName: String? = nil) {
    self.init(source: .file(url, temporary: temporaryName != nil),
      name: temporaryName ?? url.lastPathComponent, model: model)
  }
  @MainActor init(source: Source, name: String, model: Model) {
    self.source = source
    self.name = name
    endpoint = model.base
    device = model.state.s("device")
    sender = model.me
    room = model.room
    key = model.draftKey
    context = model.messageContext()
    collection = model.saved ? model.collection : ""
  }
  func cleanup() {
    if case .file(let url, true) = source { try? FileManager.default.removeItem(at: url) }
  }
  @MainActor func valid(in m: Model) -> Bool {
    sender == m.me && endpoint == m.base && device == m.state.s("device")
      && !room.isEmpty && !m.chat(room).isEmpty
      && !(context.i("thread") > 0
        && m.messages.contains {
          $0.s("room") == room && $0.seq == context.i("thread") && $0.b("deleted")
        })
  }
}

// Updating progress should redraw only the visible meters, not the transcript.
@MainActor final class ActiveUpload: ObservableObject {
  let item: UploadSelection
  var task: Task<Void, Never>?
  @Published var progress = 0.0
  init(_ item: UploadSelection) { self.item = item }
}

extension Model {
  var uploading: Bool { !activeUploads.isEmpty }
  var pendingMediaWarning: String {
    var notes = [String]()
    if recording != nil { notes.append("Голосовое сообщение не сохранится.") }
    if uploading || !failedUploads.isEmpty {
      notes.append("Незавершённые загрузки отменятся. Файлы придётся выбрать заново.")
    }
    return notes.joined(separator: " ")
  }
  func withMediaWarning(_ text: String) -> String {
    [text, pendingMediaWarning].filter { !$0.isEmpty }.joined(separator: "\n\n")
  }
  var transferHere: UploadSelection? {
    activeUploads[draftKey]?.item ?? failedUploads[draftKey]
  }
  var transfers: [UploadSelection] {
    (Array(failedUploads.values) + activeUploads.values.map(\.item))
      .sorted { $0.key < $1.key }
  }
  var failedThreadUpload: UploadSelection? {
    failedUploads.values.first { $0.room == room && $0.context.i("thread") > 0 }
  }
  func transferSummary(room: String) -> UploadSelection? {
    failedUploads.values.first { $0.room == room }
      ?? activeUploads.values.first { $0.item.room == room }?.item
  }
  func upload(_ url: URL, temporaryName: String? = nil) {
    beginUpload(UploadSelection(url, model: self, temporaryName: temporaryName))
  }
  var uploadDevice: String { hosting ? "host-" + me : state.s("device") }
  func resumeCleanup() {
    guard state.i("uploadAPI") >= 1 else { return }
    for ticket in uploadCancellations where cleanupInFlight.insert(ticket).inserted {
      let device = state.s("device")
      Task {
        defer { cleanupInFlight.remove(ticket) }
        guard device == state.s("device"), uploadCancellations.contains(ticket) else { return }
        do {
          let receipt = try await api("cancelUpload", ["ticket": ticket])
          guard device == state.s("device"), receipt["cancelled"] is Bool else { return }
          uploadCancellations.remove(ticket)
          persist()
        } catch {
          if device == state.s("device") { nextCleanup = Date().addingTimeInterval(30) }
        }
      }
    }
  }
  func dismissTransfer(key: String? = nil, notify: Bool = true) {
    let id = key ?? draftKey
    let item = activeUploads[id]?.item ?? failedUploads[id]
    documentTickets.removeValue(forKey: id)
    if let active = activeUploads.removeValue(forKey: id) {
      active.task?.cancel()
      active.item.cleanup()
    }
    failedUploads.removeValue(forKey: id)?.cleanup()
    if notify, let item, state.i("uploadAPI") >= 1, item.device == state.s("device"),
      item.sender == me, item.endpoint == base
    {
      uploadCancellations.insert(item.ticket)
      persist()
      resumeCleanup()
    }
  }
  func clearTransfers() {
    for item in transfers { dismissTransfer(key: item.key, notify: false) }
  }
  func checkTransfers() {
    for item in transfers where !item.valid(in: self) { dismissTransfer(key: item.key) }
  }
  func retryUpload(key: String? = nil) {
    let id = key ?? draftKey
    guard activeUploads[id] == nil, recording?.selection.key != id,
      id != draftKey || !readOnly, let saved = failedUploads.removeValue(forKey: id)
    else { return }
    startUpload(saved)
  }
  func skipFile(_ item: UploadSelection) {
    guard failedUploads[item.key]?.ticket == item.ticket, activeUploads[item.key] == nil,
      item.valid(in: self), let next = item.nextFile(skipped: true) else { return }
    let selected = documentTickets[item.key] == item.ticket
    dismissTransfer(key: item.key)
    if selected { documentTickets[item.key] = next.ticket }
    startUpload(next)
  }
  func beginUpload(_ selected: UploadSelection) {
    guard selected.key == draftKey, !readOnly else {
      selected.cleanup()
      return
    }
    guard transferHere == nil, recording == nil else {
      selected.cleanup()
      hint(recording != nil ? "Сначала завершите запись" : "Сначала завершите текущую загрузку")
      return
    }
    startUpload(selected)
  }
  private func startUpload(_ selected: UploadSelection) {
    guard selected.valid(in: self) else {
      selected.cleanup()
      return
    }
    let key = selected.key
    var item = selected
    item.issue = ""
    let attempt = ActiveUpload(item)
    activeUploads[key] = attempt
    attempt.task = Task {
      defer {
        if activeUploads[key] === attempt { activeUploads.removeValue(forKey: key) }
        attempt.task = nil
      }
      do {
        try Task.checkCancellation()
        if case .file(let url, _) = item.source {
          let resource = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
          guard resource.isRegularFile == true, let size = resource.fileSize,
            size <= 50 * 1024 * 1024, size > 0
          else { throw Problem("Размер файла от 1 байта до 50 МБ") }
        }
        let name = item.name.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "file"
        var req = try request("/api/v1/upload?room=" + item.room + "&name=" + name)
        req.httpMethod = "POST"
        req.setValue(item.ticket, forHTTPHeaderField: "X-XCN-Upload")
        req.timeoutInterval = 180
        let delegate = Transfer { [weak self, weak attempt] p in
          Task { @MainActor in
            guard let self, let attempt, self.activeUploads[key] === attempt else { return }
            attempt.progress = min(1, p)
          }
        }
        let (d, res): (Data, URLResponse)
        switch item.source {
        case .text(let text):
          req.setValue("text/plain;charset=utf-8", forHTTPHeaderField: "Content-Type")
          (d, res) = try await session.upload(for: req, from: Data(text.utf8), delegate: delegate)
        case .file(let url, _):
          (d, res) = try await session.upload(for: req, fromFile: url, delegate: delegate)
        }
        #if QA
          try await inspectResponse?("upload")
        #endif
        try Task.checkCancellation()
        guard activeUploads[key] === attempt, item.valid(in: self) else {
          item.cleanup()
          return
        }
        let result = try check(d, res)
        guard !result.s("file").isEmpty else { throw Problem("Сервер не подтвердил загрузку") }
        var upload: Obj = [
          "room": item.room, "cid": UUID().uuidString, "file": result.s("file"),
          "uploadTicket": item.ticket,
          "filename": item.name, "text": "", "collection": item.collection,
        ]
        if case .text(let text) = item.source {
          upload["localText"] = text
        }
        if documentTickets[item.key] == item.ticket {
          documentTickets.removeValue(forKey: item.key)
          drafts[item.key] = ""
        }
        queue.append(upload.merging(item.context) { _, v in v })
        if item.key == draftKey && reply.seq == item.context.i("reply")
          && quoteText == item.context.s("quoteText")
        {
          reply = [:]
          quoteText = ""
        }
        persist()
        item.cleanup()
        flush()
        if let next = item.nextFile(), activeUploads[key] === attempt { startUpload(next) }
      } catch {
        guard activeUploads[key] === attempt, !Task.isCancelled, item.valid(in: self) else {
          item.cleanup()
          return
        }
        item.issue = describe(error)
        failedUploads[item.key] = item
        if item.room != room {
          hint("Не удалось загрузить файл · " + title(chat(item.room)))
        }
      }
    }
  }
}

struct AttachmentSummary: View {
  @EnvironmentObject var m: Model
  let item: UploadSelection
  var body: some View {
    if let active = m.activeUploads[item.key] {
      TransferStatus(active: active, compact: true)
    } else {
      Text("Сбой загрузки").foregroundStyle(Color.danger).fixedSize()
    }
    if item.context.i("thread") > 0 {
      Image(systemName: "bubble.left.and.bubble.right").foregroundStyle(Color.muted)
    }
    Text(item.displayName).truncationMode(.middle).foregroundStyle(Color.muted)
  }
}

private struct TransferStatus: View {
  @EnvironmentObject var m: Model
  @ObservedObject var active: ActiveUpload
  let compact: Bool
  var body: some View {
    let percent = Int(active.progress * 100)
    if compact {
      Text(percent == 100 ? "Ждём ответа" : "Загрузка \(percent)%")
        .monospacedDigit().foregroundStyle(m.accent).layoutPriority(1)
    } else if percent == 100 {
      Text("Ждём ответа сервера…").font(.caption).foregroundStyle(Color.muted)
    } else {
      HStack {
        ProgressView(value: active.progress).tint(m.accent)
        Text("\(percent)%").font(.caption).monospacedDigit().foregroundStyle(Color.muted)
      }
    }
  }
}

struct TransferBar: View {
  @EnvironmentObject var m: Model
  let item: UploadSelection
  var overview = false
  var body: some View {
    HStack(spacing: 12) {
      Image(systemName: "paperclip").foregroundStyle(Color.muted)
      VStack(alignment: .leading, spacing: 3) {
        if overview {
          Text(m.title(m.chat(item.room)) + (item.context.i("thread") > 0 ? " · Ветка" : ""))
            .font(.caption).foregroundStyle(Color.muted).lineLimit(1)
        }
        Text(item.displayName).font(.system(size: 13, weight: .medium)).lineLimit(1).truncationMode(
          .middle)
        if let active = m.activeUploads[item.key] {
          TransferStatus(active: active, compact: false)
        } else if !item.issue.isEmpty {
          Text(item.issue).font(.caption).foregroundStyle(Color.danger).lineLimit(2).help(
            item.issue)
        }
      }.frame(maxWidth: .infinity, alignment: .leading)
      if !item.issue.isEmpty {
        Icon("arrow.clockwise", "Повторить загрузку") { m.retryUpload(key: item.key) }
          .foregroundStyle(m.accent)
        if !item.remainder.isEmpty {
          Icon("forward.end", "Пропустить файл") { m.skipFile(item) }
        }
      }
      Icon("xmark", item.remainder.isEmpty ? "Отменить загрузку" : "Отменить оставшиеся загрузки") { m.dismissTransfer(key: item.key) }
    }.padding(.leading, 13).padding(.trailing, 4).padding(.vertical, overview ? 10 : 5)
      .background(Color.surface, in: RoundedRectangle(cornerRadius: 14))
  }
}
