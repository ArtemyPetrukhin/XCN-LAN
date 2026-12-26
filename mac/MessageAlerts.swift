import SwiftUI
import UserNotifications

enum AlertMode: String, CaseIterable {
  case all, important, off

  init(room: Obj) {
    self = Self(rawValue: room.s("alerts")) ?? (room.b("mute") ? .off : .all)
  }
  var title: String {
    switch self {
    case .all: return "Все сообщения"
    case .important: return "Важные"
    case .off: return "Выключены"
    }
  }
  var symbol: String {
    switch self {
    case .all: return "bell"
    case .important: return "at"
    case .off: return "bell.slash"
    }
  }
}

// Only identifiers used to navigate are kept in a notification. In particular,
// the body never includes excerpts, file names or the text of a reply.
struct MessageAlert {
  enum Kind: Int {
    case message, comment, reply, mention
  }
  let node: String
  let device: String
  let profile: String
  let room: String
  let seq: Int
  let thread: Int
  let kind: Kind
  let date = Date()

  var body: String {
    switch kind {
    case .mention: return thread > 0 ? "Вас упомянули в ветке" : "Вас упомянули"
    case .reply: return thread > 0 ? "Вам ответили в ветке" : "Вам ответили"
    case .comment: return "Новый комментарий"
    case .message: return thread > 0 ? "Сообщение в ветке" : "Новое сообщение"
    }
  }
  var identifier: String { "chat." + device + "." + room + "." + String(seq) }
  var payload: Obj {
    [
      "xcn": 1, "node": node, "device": device, "profile": profile, "room": room,
      "seq": seq, "thread": thread, "kind": kind.rawValue,
    ]
  }
  init?(payload: Obj) {
    guard payload.i("xcn") == 1, let raw = payload["kind"] as? Int, let value = Kind(rawValue: raw),
      payload.i("seq") > 0, payload.i("thread") >= 0,
      !payload.s("node").isEmpty, !payload.s("device").isEmpty,
      !payload.s("profile").isEmpty, !payload.s("room").isEmpty
    else { return nil }
    node = payload.s("node")
    device = payload.s("device")
    profile = payload.s("profile")
    room = payload.s("room")
    seq = payload.i("seq")
    thread = payload.i("thread")
    kind = value
  }
  init(node: String, device: String, profile: String, message: Obj, kind: Kind) {
    self.node = node
    self.device = device
    self.profile = profile
    room = message.s("room")
    seq = message.seq
    thread = message.i("thread")
    self.kind = kind
  }
  func outranks(_ other: MessageAlert) -> Bool {
    if kind != other.kind { return kind.rawValue > other.kind.rawValue }
    return seq > other.seq
  }
  static func classify(_ item: Obj, room: Obj, me: String, parent: Obj?) -> Kind? {
    let mode = AlertMode(room: room)
    guard mode != .off, room.s("kind") != "saved",
      !item.b("silent"), !item.b("deleted"), item.s("uid") != me, parent?.b("deleted") != true
    else { return nil }
    let root = item.i("thread")
    let reads = room.obj("discussions")
    let seen =
      root > 0 && room["discussions"] != nil
      ? max(reads.obj("0").i("seen"), reads.obj(String(root)).i("seen")) : room.i("seen")
    guard item.seq > seen else { return nil }
    if (item["mentions"] as? [String])?.contains(me) == true { return .mention }
    if item.i("reply") > 0 && item.s("author") == me { return .reply }
    if root > 0 && parent?.s("room") == room.id && parent?.s("uid") == me { return .comment }
    return mode == .all ? .message : nil
  }
}

extension Model {
  private func removeAlerts(_ ids: [String]) {
    #if !QA
      guard !ids.isEmpty else { return }
      let center = UNUserNotificationCenter.current()
      center.removePendingNotificationRequests(withIdentifiers: ids)
      center.removeDeliveredNotifications(withIdentifiers: ids)
    #endif
  }

  func clearAlerts() {
    removeAlerts(notified.values.map(\.identifier))
    notified.removeAll()
  }

  func processAlerts(_ delta: [Obj], previous: Set<String>, initial: Bool) {
    let floor = alertHighWater
    for item in delta { alertHighWater = max(alertHighWater, item.seq) }
    guard prefs.b("notify"), !initial else {
      clearAlerts()
      return
    }
    guard !notified.isEmpty || !delta.isEmpty else { return }
    let available = Dictionary(uniqueKeysWithValues: rooms.map { ($0.id, $0) })
    let fresh = delta.filter { item in
      guard item.seq > floor, previous.contains(item.s("room")), item.s("uid") != me,
        !item.b("deleted"), !item.b("silent")
      else { return false }
      return !readingWindowActive || room != item.s("room") || discussion.seq != item.i("thread")
    }
    var lookup = Set(fresh.compactMap { $0["thread"] as? Int })
    for old in notified.values {
      lookup.insert(old.seq)
      if old.thread > 0 { lookup.insert(old.thread) }
    }
    var byID = [Int: Obj]()
    for id in lookup { byID[id] = book.message(id) }

    var remove = [String]()
    for (id, old) in notified {
      guard let room = available[id], let item = byID[old.seq],
        MessageAlert.classify(item, room: room, me: me, parent: byID[old.thread]) == old.kind
      else {
        remove.append(old.identifier)
        notified.removeValue(forKey: id)
        continue
      }
    }
    var best = [String: MessageAlert]()
    for item in fresh {
      let id = item.s("room")
      guard let chat = available[id],
        let kind = MessageAlert.classify(item, room: chat, me: me, parent: byID[item.i("thread")])
      else { continue }
      let notice = MessageAlert(
        node: alertNode, device: state.s("device"), profile: me, message: item, kind: kind)
      if let other = best[id], !notice.outranks(other) { continue }
      best[id] = notice
    }
    for (id, notice) in best {
      if let old = notified[id] {
        if old.date.timeIntervalSinceNow > -8 && !notice.outranks(old) { continue }
        remove.append(old.identifier)
      }
      notified[id] = notice
      #if QA
        inspectAlert?(notice)
      #else
        let content = UNMutableNotificationContent()
        content.title = title(chat(id))
        content.body = notice.body
        content.userInfo = notice.payload
        if prefs["sound"] as? Bool != false { content.sound = .default }
        UNUserNotificationCenter.current().add(
          UNNotificationRequest(identifier: notice.identifier, content: content, trigger: nil))
      #endif
    }
    removeAlerts(remove)
  }

  @discardableResult func openAlert(_ note: MessageAlert) -> Bool {
    guard page == "chat", connected, note.node == alertNode, note.profile == me,
      note.device == state.s("device"), prefs.b("notify")
    else { return false }
    let destination = chat(note.room)
    let mode = AlertMode(room: destination)
    guard !destination.isEmpty, mode != .off, mode != .important || note.kind != .message
    else { return false }
    if let target = book.message(note.seq) {
      guard target.s("room") == note.room, target.i("thread") == note.thread, !target.b("deleted"),
        !target.b("silent"), target.s("uid") != me
      else { return false }
    }
    if recording != nil {
      hint("Сначала завершите запись")
      return false
    }
    if !modal.isEmpty || DocumentSession.current != nil || !reply.isEmpty {
      hint("Завершите текущее действие, чтобы перейти к сообщению")
      return false
    }
    openChat(note.room)
    if canJump { openMessage(note.seq, source: .pending) }
    return true
  }

  func setAlertMode(_ mode: AlertMode, room: String) {
    guard !chat(room).isEmpty, AlertMode(room: chat(room)) != mode else { return }
    action("alerts", ["room": room, "mode": mode.rawValue])
  }

  func followAlert(_ note: MessageAlert) {
    if !connected {
      waitingAlert = note
      return
    }
    openAlert(note)
  }
}

struct RoomAlertMenu: View {
  @EnvironmentObject var m: Model
  let room: Obj
  var body: some View {
    let mode = AlertMode(room: room)
    if room.s("kind") != "saved" {
      if m.state.i("alertAPI") > 0 {
        Menu {
          ForEach(AlertMode.allCases, id: \.rawValue) { option in
            Button {
              m.setAlertMode(option, room: room.id)
            } label: {
              Label(option.title, systemImage: option == mode ? "checkmark" : option.symbol)
            }
          }
          Divider()
          Text("Важные включают упоминания, ответы вам и комментарии к вашим сообщениям")
          if !m.prefs.b("notify") {
            Button("Открыть настройки уведомлений…") {
              m.navigate(3)
              m.panel = "1"
            }
          }
        } label: {
          Label("Уведомления · " + mode.title, systemImage: mode.symbol)
        }
      } else {
        Button(room.b("mute") ? "Включить звук" : "Без звука") {
          m.action("mute", ["room": room.id, "value": !room.b("mute")])
        }
      }
    }
  }
}

struct ProfileAlertSettings: View {
  @EnvironmentObject var m: Model
  @State private var permission: UNAuthorizationStatus?
  @State private var requesting = false

  var body: some View {
    Toggle(
      "Уведомления профиля",
      isOn: Binding(
        get: { m.prefs.b("notify") },
        set: { enabled in
          if enabled { request() } else { m.pref("notify", false) }
        })
    ).line().disabled(requesting)
    VStack(alignment: .leading, spacing: 9) {
      Text(
        "Настройка синхронизируется на ваших устройствах. Для каждого чата можно выбрать собственный режим в меню «Уведомления»."
      )
      Text("В режиме «Важные» останутся упоминания, ответы вам и комментарии к вашим сообщениям.")
      if permission == .denied {
        Label(
          "Для этого Mac разрешите уведомления ХСН в системных настройках.",
          systemImage: "bell.slash")
      } else if permission == .notDetermined && m.prefs.b("notify") {
        Button("Разрешить уведомления на этом Mac") { request() }.foregroundStyle(m.accent)
          .disabled(requesting)
      }
    }.font(.system(size: 14)).foregroundStyle(Color.muted).fixedSize(
      horizontal: false, vertical: true
    )
    .task { await refreshPermission() }
    .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification))
    { _ in
      Task { await refreshPermission() }
    }
  }
  private func refreshPermission() async {
    #if !QA
      permission = await UNUserNotificationCenter.current().notificationSettings()
        .authorizationStatus
    #endif
  }
  private func request() {
    let device = m.state.s("device")
    guard !device.isEmpty, !requesting else { return }
    requesting = true
    Task {
      defer { requesting = false }
      #if !QA
        let allowed =
          (try? await UNUserNotificationCenter.current().requestAuthorization(options: [
            .alert, .sound,
          ])) ?? false
        await refreshPermission()
        guard m.state.s("device") == device else { return }
        if !allowed {
          m.hint("Разрешите уведомления в настройках macOS")
          return
        }
      #endif
      m.pref("notify", true)
    }
  }
}
