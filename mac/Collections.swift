import SwiftUI

struct CollectionSession: Identifiable {
  let id = UUID()
  let original: String
  let version: Int?
  let item: Obj
  let selected: Bool
}

extension Model {
  var collectionKeys: [String: String] { chat(me)["collectionKeys"] as? [String: String] ?? [:] }
  var collectionVersion: Int? { chat(me)["collectionVersion"] as? Int }
  func editCollection(_ name: String = "", item: Obj = [:]) {
    menuSeq = 0
    collectionEditor = CollectionSession(
      original: name, version: collectionVersion, item: item, selected: collection == name)
    modal = "collection"
  }
  func collectionMove(_ item: Obj, to title: String) -> Obj {
    var data: Obj = ["collection": title]
    if let version = collectionVersion {
      data["version"] = version
      data["previous"] = item.s("collection")
    }
    return data
  }
  func changeCollection(_ active: CollectionSession, title: String, remove: Bool, cid: String)
    async throws
  {
    guard connected else { throw Problem("Нет связи. Попробуйте после подключения.") }
    let device = state.s("device")
    let account = me
    let space = cache
    let original = active.original
    func current() -> Bool { device == state.s("device") && account == me && cache == space }
    defer { if current() { sync() } }
    if let version = active.version {
      var request: Obj = [
        "cid": cid, "room": account,
        "mode": remove ? "remove" : original.isEmpty ? "create" : "rename",
      ]
      if !remove { request["title"] = title }
      if !original.isEmpty {
        request["version"] = version
        request["name"] = original
      }
      if active.item.seq > 0 {
        request["seq"] = active.item.seq
        request["previous"] = active.item.s("collection")
      }
      do { _ = try await api("manageCollection", request) } catch let e as URLError
        where [.timedOut, .networkConnectionLost].contains(e.code)
      {
        try Task.checkCancellation()
        guard current(), connected else { throw e }
        _ = try await api("manageCollection", request)
      }
    } else {
      guard original.isEmpty, !remove else {
        throw Problem("Обновите сервер, чтобы изменить подборку.")
      }
      _ = try await api("prefs", ["key": "collections", "value": collections + [title]])
      if active.item.seq > 0 && current() {
        _ = try await api(
          "collection", ["room": account, "seq": active.item.seq, "collection": title])
      }
    }
    guard current(), modal == "collection", collectionEditor?.id == active.id else { return }
    if active.item.seq > 0 || original.isEmpty || active.selected {
      collection = remove ? "" : title
    }
    modal = ""
    if remove {
      hint("Подборка удалена. Все записи сохранены.")
    } else if active.item.seq > 0 {
      hint("Запись в подборке «" + title + "»")
    }
  }
}

struct CollectionEditor: View {
  @EnvironmentObject var m: Model
  let session: CollectionSession
  @State private var text: String
  @State private var busy = false
  @State private var warning = ""
  @State private var removal = false
  @State private var cid = UUID().uuidString
  @FocusState private var focused: Bool

  init(_ session: CollectionSession) {
    self.session = session
    _text = State(initialValue: session.original)
  }
  private var title: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var creating: Bool { session.original.isEmpty }
  private var changed: Bool { !creating && session.version != m.collectionVersion }
  private var problem: String {
    if changed { return "Подборки изменились на другом устройстве. Откройте список заново." }
    if removal { return "" }
    if creating && m.collections.count >= 128 { return "Можно создать не больше 128 подборок." }
    if title.utf8.count > 200 || title.unicodeScalars.count > 64 {
      return "Сократите название до 64 символов и 200 байт."
    }
    if ["все записи", "без подборки"].contains(title.lowercased()) {
      return "Выберите другое название"
    }
    if m.collections.contains(where: {
      $0 != session.original && $0.lowercased() == title.lowercased()
    }) {
      return "Такое название уже есть"
    }
    return ""
  }
  private var blocked: Bool {
    busy || !problem.isEmpty || (!removal && (title.isEmpty || title == session.original))
  }
  private func submit() {
    guard !blocked else { return }
    busy = true
    warning = ""
    let name = title
    let remove = removal
    let token = cid
    Task {
      defer { busy = false }
      do {
        try await m.changeCollection(session, title: name, remove: remove, cid: token)
      } catch is CancellationError {} catch { warning = m.describe(error) }
    }
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      if removal {
        Label("Удалить подборку?", systemImage: "trash").font(.system(size: 16, weight: .semibold))
        Text(
          "«" + session.original
            + "» исчезнет со всех ваших устройств. Заметки и файлы останутся в «Избранном»."
        ).fixedSize(horizontal: false, vertical: true)
      } else {
        TextField("Название подборки", text: $text).field().focused($focused).disabled(busy)
          .onAppear { focused = true }.onSubmit { submit() }
          .onChange(of: text) {
            warning = ""
            cid = UUID().uuidString
          }
        if session.item.seq > 0 {
          Text("Запись сразу попадёт в эту подборку.").foregroundStyle(Color.muted)
        }
      }
      if !busy && (!problem.isEmpty || !warning.isEmpty) {
        Text(problem.isEmpty ? warning : problem).foregroundStyle(Color.danger).fixedSize(
          horizontal: false, vertical: true)
      }
      if removal {
        Button(action: submit) {
          Text(busy ? "Удаляем…" : "Удалить").frame(maxWidth: .infinity, minHeight: 42)
            .font(.system(size: 15, weight: .semibold)).foregroundStyle(.white)
            .background(Color(hex: "B82638"), in: Capsule())
        }.disabled(blocked).opacity(blocked ? 0.55 : 1)
      } else {
        if blocked {
          Text(busy ? "Сохраняем…" : creating ? "Создать" : "Сохранить")
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(Color.muted).frame(maxWidth: .infinity, minHeight: 44)
            .background(Color.surface, in: Capsule())
            .accessibilityAddTraits(.isButton).disabled(true)
        } else {
          Big(creating ? "Создать" : "Сохранить") { submit() }
        }
        if !creating {
          Button {
            removal = true
            warning = ""
            cid = UUID().uuidString
          } label: {
            Label("Удалить подборку", systemImage: "trash").foregroundStyle(Color.danger).frame(
              maxWidth: .infinity, minHeight: 28)
          }.disabled(busy || changed)
        }
      }
      Button {
        if removal {
          removal = false
          warning = ""
          cid = UUID().uuidString
        } else {
          m.modal = ""
        }
      } label: {
        Text("Отмена").foregroundStyle(Color.muted).frame(maxWidth: .infinity, minHeight: 26)
      }.disabled(busy)
    }.font(.system(size: 14))
  }
}
