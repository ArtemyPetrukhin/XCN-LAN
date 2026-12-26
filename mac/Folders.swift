import SwiftUI

extension Model {
  // New servers merge just the edited entry inside a transaction. Keep the
  // existing full-list protocol for Macs hosting earlier versions.
  func changeFolder(_ command: Obj) async throws {
    defer { sync() }
    let list: [Obj]
    if state.i("folderAPI") >= 1 {
      let response = try await api("folder", command)
      list = response.list("folders")
      guard !list.isEmpty else { throw Problem("Сервер не подтвердил сохранение") }
    } else {
      var previous = folders
      let index = previous.firstIndex { $0.id == command.id }
      switch command.s("action") {
      case "move":
        guard let i = index,
          let destination = previous.firstIndex(where: { $0.id == command.s("target") })
        else { throw Problem("Папка недоступна") }
        previous.insert(previous.remove(at: i), at: destination)
      case "remove", "save":
        if let i = index {
          guard NSDictionary(dictionary: previous[i]).isEqual(to: command.obj("base")) else {
            throw Problem("Папку изменили на другом устройстве.")
          }
          if command.s("action") == "remove" {
            previous.remove(at: i)
          } else {
            previous[i] = command.obj("value")
          }
        } else if command["base"] == nil && command.s("action") == "save" {
          previous.append(command.obj("value"))
        } else {
          throw Problem("Папку удалили на другом устройстве.")
        }
      default: throw Problem("Неверное действие с папкой")
      }
      _ = try await api("prefs", ["key": "folders", "value": previous])
      list = previous
    }
    confirmedPreference("folders", value: list)
    if !list.contains(where: { $0.id == folder }) { folder = "all" }
  }
  @discardableResult func moveFolder(_ id: String, to target: String) -> Bool {
    guard !movingFolder, id != target, folders.contains(where: { $0.id == id }),
      folders.contains(where: { $0.id == target })
    else { return false }
    movingFolder = true
    let device = state.s("device")
    Task {
      defer { if device == state.s("device") { movingFolder = false } }
      guard device == state.s("device") else { return }
      do { try await changeFolder(["action": "move", "id": id, "target": target]) } catch {
        if device == state.s("device") { hint(describe(error)) }
      }
    }
    return true
  }
  func shiftFolder(_ id: String, by offset: Int) {
    let list = folders
    guard let index = list.firstIndex(where: { $0.id == id }), list.indices.contains(index + offset)
    else { return }
    moveFolder(id, to: list[index + offset].id)
  }
}

struct FolderEditor: View {
  @EnvironmentObject var m: Model
  @State private var name = ""
  @State private var color = palette[0]
  @State private var sort = 0
  @State private var hide = false
  @State private var ids = [String]()
  @State private var search = ""
  @State private var selectedOnly = false
  @State private var base = Obj()
  @State private var started = false
  @State private var issue = ""
  @State private var saving = false
  @State private var visible = false
  @State private var newID = UUID().uuidString

  private var current: Obj { m.folders.first(where: { $0.id == m.panel }) ?? [:] }
  private var changed: Bool {
    started && m.panel != "new"
      && (current.isEmpty || !NSDictionary(dictionary: current).isEqual(to: base))
  }
  private var title: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var allowed: Bool { !title.isEmpty && title.unicodeScalars.count <= 64 }
  private func automatic(_ room: Obj) -> Bool {
    m.panel == "all" || (m.panel == "private" && room.s("kind") == "direct")
  }
  private func includes(_ room: Obj) -> Bool {
    automatic(room) || ids.contains(room.id)
  }
  var body: some View {
    Group {
      if m.panel.isEmpty {
        VStack(alignment: .leading, spacing: 17) {
          Text("Папки чатов").heading()
          Text(
            "Чтобы изменить порядок, перетащите папку в списке слева или откройте её меню правой кнопкой."
          ).foregroundStyle(Color.muted)
          Button("Создать папку") { m.panel = "new" }.foregroundStyle(m.accent)
          Spacer()
        }.padding(26)
      } else {
        VStack(spacing: 0) {
          HStack {
            Icon("chevron.left", "Назад") { m.panel = "" }
            Text(m.panel == "new" ? "Новая папка" : "Изменить папку").heading()
            Button(saving ? "Сохраняю…" : "Сохранить") { save() }
              .foregroundStyle(m.accent).disabled(!allowed || changed || saving)
          }.line().padding(.horizontal, 26)
          ScrollView {
            VStack(alignment: .leading, spacing: 18) {
              if changed {
                conflict
              } else if !issue.isEmpty {
                Text(issue).foregroundStyle(Color.danger)
              }
              HStack(spacing: 14) {
                Image(systemName: "folder").font(.system(size: 25)).foregroundStyle(
                  Color(hex: color)
                )
                .frame(width: 54, height: 54).background(
                  Color(hex: color).opacity(0.14), in: RoundedRectangle(cornerRadius: 16))
                VStack(alignment: .leading, spacing: 6) {
                  Text("Название папки").font(.system(size: 13)).foregroundStyle(Color.muted)
                  TextField("Например, Проекты", text: $name).field().accessibilityLabel(
                    "Название папки"
                  )
                  .onSubmit { if allowed && !changed { save() } }
                }
              }
              if title.unicodeScalars.count > 64 {
                Text("До 64 символов · сейчас \(title.unicodeScalars.count)").foregroundStyle(
                  Color.danger)
              }
              Swatches(selected: color, neutral: true) { color = $0 }
              VStack(spacing: 2) {
                Picker("Сортировка", selection: $sort) {
                  Text("Сначала новые").tag(0)
                  Text("Сначала непрочитанные").tag(1)
                  Text("По названию").tag(2)
                }.line()
                Toggle("Скрыть прочитанные", isOn: $hide).toggleStyle(.switch).padding(.vertical, 8)
              }.padding(.horizontal, 16).padding(.vertical, 4).background(
                Color.surface, in: RoundedRectangle(cornerRadius: 16))
              members
              if !["new", "all"].contains(m.panel) && !changed {
                Button("Удалить папку") {
                  if confirm(
                    "Удалить папку?",
                    "Папка «" + base.s("title") + "» исчезнет со всех устройств. Чаты сохранятся.")
                  {
                    save(removing: true)
                  }
                }.foregroundStyle(Color.danger)
              }
            }.frame(maxWidth: 620, alignment: .leading).padding(26).disabled(saving)
          }
        }
      }
    }.onAppear {
      visible = true
      if !started {
        if !current.isEmpty { load(current) }
        started = true
      }
    }.onDisappear { visible = false }
  }
  @ViewBuilder private var members: some View {
    let rooms = m.rooms.filter { $0.s("kind") != "saved" }
    let chosen = rooms.filter(includes)
    let q = search.trimmingCharacters(in: .whitespacesAndNewlines)
    let displayed = (selectedOnly ? chosen : rooms).filter {
      q.isEmpty || m.title($0).localizedCaseInsensitiveContains(q)
    }
    HStack {
      Text("Чаты в папке").bold()
      Spacer()
      Text("\(chosen.count) из \(rooms.count)").font(.system(size: 13)).foregroundStyle(Color.muted)
    }
    if rooms.count > 4 || !search.isEmpty || selectedOnly {
      HStack {
        TextField("Найти чат", text: $search).field()
        if m.panel != "all" {
          Toggle("Выбранные", isOn: $selectedOnly).toggleStyle(.button).tint(m.accent)
        }
      }
    }
    if m.panel == "all" {
      Text("Новые чаты попадут сюда автоматически.").foregroundStyle(Color.muted)
    }
    if m.panel == "private" {
      Text("Личные чаты добавляются автоматически.").foregroundStyle(Color.muted)
    }
    if displayed.isEmpty {
      Text(selectedOnly && q.isEmpty ? "В папке пока нет чатов" : "Чаты не найдены")
        .foregroundStyle(Color.muted)
    }
    LazyVStack(spacing: 0) {
      ForEach(displayed, id: \.id) { r in
        HStack {
          GroupAvatar(room: r, size: 38)
          Text(m.title(r)).lineLimit(2)
          Spacer()
          Toggle(
            "",
            isOn: Binding(
              get: { includes(r) },
              set: { v in
                if v {
                  if !ids.contains(r.id) { ids.append(r.id) }
                } else {
                  ids.removeAll { $0 == r.id }
                }
              })
          ).labelsHidden().accessibilityLabel(m.title(r)).disabled(automatic(r))
        }.line()
      }
    }
  }
  private var conflict: some View {
    VStack(alignment: .leading, spacing: 10) {
      Label(
        current.isEmpty
          ? "Папку удалили на другом устройстве" : "Папку изменили на другом устройстве",
        systemImage: "exclamationmark.triangle"
      ).font(.headline)
      if !current.isEmpty {
        Text("Сейчас на сервере · " + current.s("title")).foregroundStyle(Color.muted)
        Button("Загрузить изменения") { load(current) }.foregroundStyle(m.accent)
      }
      Button("Сохранить как новую") { save(copy: true) }.foregroundStyle(m.accent).disabled(
        !allowed)
      if !issue.isEmpty { Text(issue).foregroundStyle(Color.danger) }
    }.padding(14).frame(maxWidth: .infinity, alignment: .leading).background(
      Color.surface, in: RoundedRectangle(cornerRadius: 14))
  }
  private func load(_ item: Obj) {
    base = item
    name = item.s("title")
    color = item.s("color")
    sort = item.i("sort")
    ids = item["ids"] as? [String] ?? []
    hide = item.b("hide")
    issue = ""
    search = ""
    selectedOnly = false
  }
  private func save(removing: Bool = false, copy: Bool = false) {
    guard !saving, !changed || copy, removing || allowed else { return }
    let page = m.panel
    let device = m.state.s("device")
    let fresh = page == "new" || copy
    let id = fresh ? newID : page
    var command: Obj = ["action": removing ? "remove" : "save", "id": id]
    if !fresh { command["base"] = base }
    if !removing {
      command["value"] =
        ["id": id, "title": title, "sort": sort, "hide": hide, "ids": ids, "color": color] as Obj
    }
    saving = true
    issue = ""
    Task {
      guard device == m.state.s("device") else { return }
      defer { saving = false }
      do {
        try await m.changeFolder(command)
        if visible && m.tab == 2 && m.panel == page { m.panel = "" }
      } catch {
        guard device == m.state.s("device") else { return }
        if visible { issue = m.describe(error) } else { m.hint(m.describe(error)) }
      }
    }
  }
}
