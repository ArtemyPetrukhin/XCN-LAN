import SwiftUI

struct PersonalTheme: Identifiable, Equatable {
  let id: String
  let version: Int
  let title: String
  let design: ChatDesign
  init(_ value: Obj) {
    id = value.id
    version = value.i("version")
    title = value.s("title")
    design = ChatDesign(settings: value.obj("design"))
  }
}

struct ThemeLibrary {
  private(set) var version = 0
  private(set) var items: [PersonalTheme] = []

  mutating func receive(_ response: Obj) {
    guard response.i("version") >= version else { return }
    version = response.i("version")
    items = response.list("items").map(PersonalTheme.init)
  }
}

extension Model {
  var themeRevision: Int? { chat(me)["themeRevision"] as? Int }

  func themes(_ command: Obj = ["mode": "list"]) async throws -> Obj {
    let space = cache
    let device = state.s("device")
    let account = me
    let writing = command.s("mode") != "list"
    func current() -> Bool { space == cache && device == state.s("device") && account == me }
    defer { if writing && current() { sync() } }
    do {
      return try await api("themeLibrary", command)
    } catch let e as URLError where writing && [.networkConnectionLost, .timedOut].contains(e.code)
    {
      try Task.checkCancellation()
      guard current(), connected else { throw e }
      return try await api("themeLibrary", command)
    }
  }
}

private struct ThemeDraft {
  enum Mode: String { case create, rename, replace, remove }
  let id: String
  let target: PersonalTheme?
  var name: String
  var mode: Mode
  init(_ item: PersonalTheme? = nil) {
    self.id = item?.id ?? UUID().uuidString
    target = item
    name = item?.title ?? ""
    mode = item == nil ? .create : .rename
  }
  var title: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  var naming: Bool { mode == .create || mode == .rename }
  var prompt: String {
    switch mode {
    case .create: return "Сохранить"
    case .rename: return "Переименовать"
    case .remove: return "Удалить"
    case .replace: return "Заменить тему"
    }
  }
  var invalid: Bool {
    naming && (title.isEmpty || title.unicodeScalars.count > 40 || title == target?.title)
  }
  func command(_ current: ChatDesign) -> Obj {
    var result: Obj = ["mode": mode.rawValue, "id": id]
    if let target { result["version"] = target.version }
    if naming { result["title"] = title }
    if mode == .create || mode == .replace { result["design"] = current.fields }
    return result
  }
}

struct MyThemes: View {
  @EnvironmentObject var m: Model
  let current: ChatDesign
  let revision: Int
  let apply: (ChatDesign) -> Void
  @State private var library = ThemeLibrary()
  @State private var editing: ThemeDraft?
  @State private var pending = false
  @State private var expanded = false
  @State private var failed = false
  @State private var error = ""
  @FocusState private var focus: Bool

  private func load() async {
    guard revision > library.version || failed else { return }
    do {
      let result = try await m.themes()
      try Task.checkCancellation()
      library.receive(result)
      failed = false
    } catch is CancellationError {} catch { if !Task.isCancelled { failed = true } }
  }

  private func begin(_ draft: ThemeDraft? = nil) {
    editing = draft
    error = ""
    focus = draft?.naming == true
  }

  private func save(_ draft: ThemeDraft) {
    guard !pending, !draft.invalid, editing?.id == draft.id else { return }
    let request = draft.command(current)
    pending = true
    error = ""
    Task { @MainActor in
      defer { pending = false }
      do {
        let data = try await m.themes(request)
        library.receive(data)
        begin()
      } catch is CancellationError {} catch {
        self.error = m.describe(error)
        failed = true
        await load()
      }
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text("Мои темы").fontWeight(.semibold)
        Spacer()
        if editing != nil {
          Button {
            begin()
          } label: {
            Image(systemName: "xmark").frame(width: 26, height: 24).contentShape(Rectangle())
          }.accessibilityLabel("Закрыть редактор темы")
        } else {
          Button {
            begin(ThemeDraft())
          } label: {
            Label(
              library.items.count >= 24 ? "24 из 24" : "Сохранить текущую",
              systemImage: "bookmark.badge.plus"
            ).fontWeight(.medium)
          }.foregroundStyle(m.accent).disabled(library.items.count >= 24)
        }
      }
      if failed {
        Button("Загрузить темы ещё раз") { Task { await load() } }.foregroundStyle(m.accent)
      }
      if let draft = editing { editor(draft) }
      ForEach(library.items.prefix(expanded ? 24 : 3)) { item in
        row(item)
      }
      if library.items.count > 3 {
        Button {
          expanded.toggle()
        } label: {
          Label(
            expanded ? "Свернуть" : "Все темы · \(library.items.count)",
            systemImage: expanded ? "chevron.up" : "chevron.down"
          ).frame(maxWidth: .infinity)
        }.foregroundStyle(m.accent)
      }
    }.font(.system(size: 13)).buttonStyle(.plain).disabled(pending).task(id: revision) {
      await load()
    }
  }

  private func row(_ item: PersonalTheme) -> some View {
    HStack(spacing: 5) {
      Button {
        apply(item.design)
        begin()
      } label: {
        HStack(spacing: 10) {
          ThemeSwatch(design: item.design).frame(width: 88, height: 65).clipped().scaleEffect(0.52)
            .frame(width: 46, height: 34)
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .overlay(
              RoundedRectangle(cornerRadius: 8).strokeBorder(
                current == item.design ? m.accent : Color.secondary.opacity(0.2)))
          Text(item.title).lineLimit(1).fontWeight(.medium)
          Spacer()
          if current == item.design {
            Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(m.accent)
          }
        }.contentShape(Rectangle())
      }.help(item.title).accessibilityLabel("Применить тему «" + item.title + "»")
      Button {
        begin(ThemeDraft(item))
      } label: {
        Image(systemName: "pencil").foregroundStyle(Color.muted).frame(width: 32, height: 32)
          .contentShape(Rectangle())
      }.accessibilityLabel("Изменить тему «" + item.title + "»")
    }
  }

  private func editor(_ draft: ThemeDraft) -> some View {
    VStack(alignment: .leading, spacing: 9) {
      if let target = draft.target, !library.items.contains(target) {
        Text("Тема изменилась на другом устройстве. Откройте её заново.").fixedSize(
          horizontal: false, vertical: true)
      } else {
        if draft.naming {
          TextField(
            "Название темы",
            text: Binding(
              get: { editing?.name ?? "" },
              set: {
                editing?.name = $0
                error = ""
              })
          )
          .textFieldStyle(.roundedBorder).focused($focus).onSubmit { save(editing ?? draft) }
          .onAppear { focus = true }
          if draft.title.unicodeScalars.count > 40 {
            Text("Не больше 40 символов").foregroundStyle(Color.danger)
          } else if draft.mode == .create {
            Text("Будет доступна на всех ваших устройствах.").font(.system(size: 12))
              .foregroundStyle(Color.muted)
          }
        } else if let target = draft.target {
          Text(
            draft.mode == .remove
              ? "Удалить «\(target.title)» из моих тем? Вид чатов сохранится."
              : "Заменить «\(target.title)» текущим оформлением? Вид чатов сохранится."
          ).fixedSize(horizontal: false, vertical: true)
        }
        if !error.isEmpty {
          Text(error).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true)
        }
        HStack(spacing: 12) {
          if !draft.naming {
            Button("Назад") {
              editing?.mode = .rename
              error = ""
            }.foregroundStyle(m.accent)
          } else if let target = draft.target {
            Button {
              editing?.mode = .remove
              error = ""
            } label: {
              Image(systemName: "trash").foregroundStyle(Color.danger).frame(width: 26, height: 28)
            }.accessibilityLabel("Удалить тему")
            Button("Заменить") {
              editing?.mode = .replace
              error = ""
            }.foregroundStyle(m.accent).disabled(target.design == current)
          }
          Spacer(minLength: 0)
          Button {
            save(draft)
          } label: {
            Text(pending ? "Секунду…" : draft.prompt).fontWeight(.semibold).padding(.horizontal, 12)
              .frame(height: 30).foregroundStyle(Color.onAccent)
              .background(draft.mode == .remove ? Color.danger : m.accent, in: Capsule())
              .contentShape(Capsule())
          }.disabled(draft.invalid)
        }
      }
    }.padding(11).background(Color.surface, in: RoundedRectangle(cornerRadius: 13))
  }
}
