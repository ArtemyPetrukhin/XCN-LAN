import SwiftUI

struct ScheduledText: Identifiable {
  let id: String, version: String, text: String, reason: String, quote: String
  let when: Date
  let silent: Bool, paused: Bool
  let thread: Int, reply: Int
  init(_ item: Obj) throws {
    guard !item.s("cid").isEmpty, !item.s("version").isEmpty, !item.s("text").isEmpty,
      item.i("sendAt") > 0,
      ["waiting", "paused"].contains(item.s("state"))
    else { throw URLError(.cannotParseResponse) }
    id = item.s("cid")
    version = item.s("version")
    text = item.s("text")
    reason = item.s("reason")
    quote = item.s("quote")
    when = Date(timeIntervalSince1970: TimeInterval(item.i("sendAt")))
    silent = item.b("silent")
    paused = item.s("state") == "paused"
    thread = item.i("thread")
    reply = item.i("reply")
  }
  var pauseNote: String {
    if reason == "source" { return "Исходное сообщение изменилось или удалено." }
    if reason == "restored" { return "После восстановления копии. Проверьте текст и время." }
    return ""
  }
}

enum SendTime {
  static func preset(_ minutes: Int, after now: Date, calendar: Calendar = .autoupdatingCurrent)
    -> Date
  {
    if minutes == 0 {
      let next = calendar.date(byAdding: .day, value: 1, to: now) ?? now.addingTimeInterval(86400)
      return calendar.date(bySettingHour: 9, minute: 0, second: 0, of: next) ?? next
    }
    let target = now.addingTimeInterval(TimeInterval(minutes * 60))
    return calendar.dateInterval(of: .minute, for: target)?.start ?? target
  }
  static func label(_ date: Date, at now: Date) -> String {
    let calendar = Calendar.autoupdatingCurrent
    let day: String
    if calendar.isDate(date, inSameDayAs: now) {
      day = "Сегодня"
    } else if let tomorrow = calendar.date(byAdding: .day, value: 1, to: now),
      calendar.isDate(date, inSameDayAs: tomorrow)
    {
      day = "Завтра"
    } else {
      let dateStyle = Date.FormatStyle().day().month(.wide)
      let style =
        calendar.isDate(date, equalTo: now, toGranularity: .year) ? dateStyle : dateStyle.year()
      day = date.formatted(style.locale(Locale(identifier: "ru_RU")))
    }
    let hour = calendar.component(.hour, from: date)
    let minute = calendar.component(.minute, from: date)
    return day + String(format: " в %02d:%02d", hour, minute)
  }
}

extension Model {
  var canSchedule: Bool {
    state.i("scheduleAPI") > 0 && !saved && !readOnly && !room.isEmpty && !current.isEmpty
      && edit.seq == 0 && recording == nil && transferHere == nil
  }
  var scheduleNow: Date { Date().addingTimeInterval(scheduleOffset) }
  func showScheduled(list: Bool = false) {
    guard modal.isEmpty, canSchedule else { return }
    menuSeq = 0
    notice = ""
    scheduling = ScheduleSession(self, list: list)
    modal = "scheduled"
  }
}

@MainActor final class ScheduleSession: ObservableObject, Identifiable {
  struct Review {
    let row: ScheduledText
    let cancel: Bool
  }
  let id = UUID()
  let overview: Bool
  let room: String, key: String, creating: Bool, context: Obj, draft: String, quotation: String
  private let lifetime: UUID
  private var listRequest = UUID()
  private var listTask: Task<Void, Never>?
  @Published var text: String
  @Published var when: Date
  @Published var silent = false
  @Published var detach = false
  @Published private(set) var selected: ScheduledText?
  @Published private(set) var items: [ScheduledText]?
  @Published var review: Review?
  @Published private(set) var busy = false
  @Published private(set) var retry: Obj?
  @Published private(set) var issue = ""
  @Published private(set) var listError = ""
  @Published private(set) var status = ""
  init(_ m: Model, list: Bool, overviewRoom: String? = nil) {
    overview = overviewRoom != nil
    creating = !list
    room = overviewRoom ?? m.room
    key = m.draftKey
    lifetime = m.book.generation
    context = list ? [:] : m.messageContext()
    draft = list ? "" : (m.drafts[m.draftKey] ?? "")
    text = draft
    quotation = list ? "" : (m.quoteText.isEmpty ? m.reply.preview : m.quoteText)
    when = SendTime.preset(15, after: m.scheduleNow)
  }
  func valid(_ m: Model) -> Bool {
    lifetime == m.book.generation && m.state.i("scheduleAPI") > 0 && !m.chat(room).isEmpty
  }
  var locked: Bool { busy || retry != nil }
  var editing: Bool { creating || selected != nil }
  var count: Int { text.messageBody.unicodeScalars.count }
  var newest: ScheduledText? {
    guard let selected else { return nil }
    return items?.first { $0.id == selected.id }
  }
  var stale: Bool { selected != nil && items != nil && selected?.version != newest?.version }
  var parent: Int { selected?.thread ?? context.i("thread") }
  var quote: String {
    if detach { return "" }
    let body = selected?.quote ?? quotation
    if !body.isEmpty { return "«" + body + "»" }
    return parent > 0
      ? "Комментарий в ветке"
      : (selected?.reply ?? context.i("reply")) > 0 ? "Ответ на сообщение" : ""
  }
  func warning(_ now: Date) -> String {
    if count > messageLimit { return "\(count) из \(messageLimit) символов" }
    if Int(when.timeIntervalSince1970) <= Int(now.timeIntervalSince1970) {
      return "Выберите будущее время"
    }
    if when.timeIntervalSince(now) > 366 * 86400 { return "Выберите время в пределах года" }
    if selected?.reason == "source" && !detach {
      return "Снимите привязку, чтобы отправить текст отдельно."
    }
    return ""
  }
  func canSave(_ m: Model) -> Bool {
    valid(m) && editing && !locked && !stale && m.connected && listError.isEmpty && count > 0
      && warning(m.scheduleNow).isEmpty
  }
  func open(_ item: ScheduledText?, at now: Date) {
    guard !locked, !creating else { return }
    selected = item
    text = item?.text ?? ""
    if let item, item.when > now {
      when = item.when
    } else {
      when = SendTime.preset(15, after: now)
    }
    detach = false
    silent = item?.silent ?? false
    review = nil
    issue = ""
    status = ""
  }
  // SwiftUI can construct two copies of the sheet during navigation. A
  // cancelled copy must never invalidate the visible sheet's pending load.
  func queueRefresh(_ m: Model) {
    guard !creating, m.scheduling === self else { return }
    listTask?.cancel()
    listTask = Task { [weak self] in
      guard let self else { return }
      await self.refresh(m)
    }
  }
  func refresh(_ m: Model) async {
    guard !Task.isCancelled, !creating, m.scheduling === self, valid(m), m.connected else { return }
    let request = UUID()
    listRequest = request
    listError = ""
    do {
      let response = try await m.api("schedule", ["room": room, "mode": "list"])
      guard request == listRequest, m.scheduling === self, valid(m) else { return }
      guard let rows = response["items"] as? [Obj] else { throw URLError(.cannotParseResponse) }
      let entries = try rows.map { try ScheduledText($0) }
      items = entries
      if let check = review,
        !entries.contains(where: { $0.id == check.row.id && $0.version == check.row.version })
      {
        review = nil
      }
    } catch is CancellationError {} catch {
      if request == listRequest, m.scheduling === self, !Task.isCancelled {
        listError = m.describe(error)
      }
    }
  }
  func save(_ m: Model) async {
    guard canSave(m) else { return }
    var request: Obj = [
      "room": room, "text": text.messageBody, "silent": silent,
      "sendAt": Int(when.timeIntervalSince1970),
    ]
    if let row = selected {
      request["mode"] = "edit"
      request["version"] = row.version
      request["cid"] = row.id
      request["detach"] = detach
    } else {
      request.merge(context) { _, value in value }
      request["mode"] = "create"
      request["cid"] = id.uuidString
      if (m.drafts[key] ?? "").utf8.elementsEqual(draft.utf8) {
        m.documentTickets[key] = id.uuidString
      }
    }
    await execute(m, request)
  }
  func accept(_ m: Model) async {
    guard !locked, let review,
      items?.contains(where: { $0.id == review.row.id && $0.version == review.row.version }) == true
    else { return }
    await execute(
      m,
      [
        "room": room, "mode": review.cancel ? "cancel" : "sendNow", "cid": review.row.id,
        "version": review.row.version,
      ])
  }
  func repeatRequest(_ m: Model) async {
    if let retry { await execute(m, retry) }
  }
  private func acknowledge(_ m: Model) {
    guard m.documentTickets[key] == id.uuidString else { return }
    m.documentTickets.removeValue(forKey: key)
    m.drafts[key] = ""
    if m.draftKey == key, m.reply.seq == context.i("reply"), m.quoteText == context.s("quoteText") {
      m.reply = [:]
      m.quoteText = ""
    }
    m.persist()
  }
  func finish(_ m: Model) {
    if m.modal != "scheduled" || m.scheduling !== self {
      listTask?.cancel()
      listTask = nil
    }
    if !busy, m.documentTickets[key] == id.uuidString { m.documentTickets.removeValue(forKey: key) }
  }
  private func execute(_ m: Model, _ command: Obj) async {
    guard !busy, valid(m), m.connected, m.scheduling === self else { return }
    busy = true
    issue = ""
    status = ""
    defer {
      busy = false
      if !valid(m) || m.scheduling !== self || retry == nil { finish(m) }
    }
    do {
      let answer: Obj
      do { answer = try await m.api("schedule", command) } catch is URLError {
        guard valid(m), m.connected, !Task.isCancelled else {
          throw URLError(.networkConnectionLost)
        }
        // A lost receipt does not tell us if the transaction committed.
        answer = try await m.api("schedule", command)
      }
      guard valid(m) else { return }
      let state = answer.s("state")
      guard answer.s("cid") == command.s("cid"), !answer.s("version").isEmpty,
        ["waiting", "sent", "canceled", "paused"].contains(state), answer.i("sendAt") > 0
      else { throw URLError(.cannotParseResponse) }
      retry = nil
      let at = Date(timeIntervalSince1970: TimeInterval(answer.i("sendAt")))
      switch state {
      case "sent": status = "Сообщение отправлено"
      case "canceled": status = "Отправка отменена"
      case "paused": status = "Отправка на паузе. Проверьте сообщение."
      default:
        status =
          (creating ? "Запланировано" : "Изменения сохранены") + " · "
          + SendTime.label(at, at: m.scheduleNow)
      }
      if creating, state != "canceled" { acknowledge(m) }
      m.sync()
      if creating || m.scheduling !== self {
        if m.scheduling === self {
          m.modal = ""
          m.composerFocus += 1
        }
        if m.modal.isEmpty, m.room == room { m.hint(status) }
        return
      }
      review = nil
      selected = nil
      await refresh(m)
    } catch {
      guard valid(m) else { return }
      if m.scheduling !== self {
        m.sync()
        if m.modal.isEmpty, m.room == room {
          m.hint("Нет подтверждения. Проверьте запланированные сообщения.")
        }
        return
      }
      if error is Problem {
        retry = nil
        issue = m.describe(error)
        review = nil
        m.sync()
        await refresh(m)
      } else {
        retry = command
        issue = "Подтверждение не пришло. Повтор запроса не создаст вторую отправку."
      }
    }
  }
}
