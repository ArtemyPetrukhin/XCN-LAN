import SwiftUI
import UserNotifications

struct Swatches: View {
  let selected: String, choose: (String) -> Void
  var body: some View {
    HStack(spacing: 9) {
      ForEach(palette, id: \.self) { x in
        Button {
          choose(x)
        } label: {
          Circle().fill(Color(hex: x)).frame(width: 28, height: 28).overlay {
            if x == selected { Image(systemName: "checkmark").bold().foregroundColor(.black) }
          }
        }.accessibilityLabel(x)
      }
    }
  }
}
struct FolderEditor: View {
  @EnvironmentObject var m: Model
  @State var name = ""
  @State var color = palette[0]
  @State var sort = 0
  @State var hide = false
  @State var ids = [String]()
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 17) {
        if m.panel.isEmpty {
          Text("Папки чатов").heading()
          Text("Перетяните папку в списке слева, чтобы изменить порядок.").foregroundStyle(
            Color.muted)
          Button("Создать папку") { m.panel = "new" }.foregroundStyle(m.accent)
        } else {
          HStack {
            Icon("chevron.left", "Назад") { m.panel = "" }
            Text(m.panel == "new" ? "Создать папку" : "Изменить папку").heading()
            Button("Сохранить") { save() }.foregroundStyle(m.accent).disabled(name.isEmpty)
          }.line()
          Text("Название").bold()
          TextField("Название папки", text: $name).field()
          Text("Цвет папки").bold()
          Swatches(selected: color) { color = $0 }
          Picker("Сортировка", selection: $sort) {
            Text("Сначала новые").tag(0)
            Text("Сначала непрочитанные").tag(1)
            Text("По названию").tag(2)
          }.line()
          Text("Чаты в папке").bold()
          ForEach(m.rooms.filter { $0.s("kind") != "saved" }, id: \.id) { r in
            let auto = m.panel == "all" || (m.panel == "private" && r.s("kind") == "direct")
            HStack {
              GroupAvatar(room: r, size: 40)
              Text(m.title(r))
              Spacer()
              Toggle(
                "",
                isOn: Binding(
                  get: { auto || ids.contains(r.id) },
                  set: { v in if v { ids.append(r.id) } else { ids.removeAll { $0 == r.id } } })
              ).disabled(auto)
            }.line()
          }
          Toggle("Скрыть прочитанные", isOn: $hide).toggleStyle(.switch).line()
          if !["new", "all"].contains(m.panel) {
            Button("Удалить папку") {
              if confirm("Удалить папку?", "Чаты сохранятся.") { save(true) }
            }.foregroundStyle(Color.danger)
          }
        }
      }.padding(26)
    }.onAppear {
      if let f = m.folders.first(where: { $0.id == m.panel }) {
        name = f.s("title")
        color = f.s("color")
        sort = f.i("sort")
        ids = f["ids"] as? [String] ?? []
        hide = f.b("hide")
      }
    }
  }
  func save(_ delete: Bool = false) {
    var list = m.folders
    let f: Obj = [
      "id": m.panel == "new" ? UUID().uuidString : m.panel, "title": name, "sort": sort,
      "hide": hide, "ids": ids, "color": color,
    ]
    if let i = list.firstIndex(where: { $0.id == m.panel }) {
      if delete {
        list.remove(at: i)
        m.folder = "all"
      } else {
        list[i] = f
      }
    } else {
      list.append(f)
    }
    m.pref("folders", list)
    m.panel = ""
  }
}
struct Invite: View {
  @EnvironmentObject var m: Model
  var body: some View {
    VStack(spacing: 14) {
      if m.status == "В сети" {
        Image(nsImage: qr(m.base + "/")).interpolation(.none).padding(28).background(
          .white, in: RoundedRectangle(cornerRadius: 15)
        ).accessibilityLabel("QR для входа")
        Text(m.base + "/").textSelection(.enabled)
        Button("Копировать ссылку") {
          copyText(m.base + "/")
          m.hint("Ссылка скопирована")
        }.foregroundStyle(m.accent)
      } else {
        Text("Сервер недоступен")
      }
      Text("Откройте ссылку в той же сети. Сверьте код заявки.").font(.system(size: 14))
        .foregroundStyle(Color.muted)
    }.frame(maxWidth: .infinity)
  }
}
struct Preferences: View {
  @EnvironmentObject var m: Model
  @State var name = ""
  @State var about = false
  var id: Int { Int(m.panel) ?? 3 }
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 18) {
        Text(sections[id].0).heading().line()
        switch id {
        case 0:
          HStack(spacing: 16) {
            Avatar(uid: m.me, size: 72)
            Button("Выбрать фото") { photo() }.foregroundStyle(m.accent)
          }
          TextField("Имя", text: $name).field()
          Text("@" + m.user(m.me).s("nick")).foregroundStyle(Color.muted)
          Button("Сохранить") {
            m.action("profile", ["name": name]) { _ in m.hint("Профиль обновлён") }
          }.foregroundStyle(m.accent)
          if !m.hosting {
            Button("Выйти") {
              if confirm("Выйти из профиля?", "Черновики на этом Mac будут удалены. Перед выходом с последнего устройства сохраните код в разделе «Устройства». Без кода потребуется личная проверка у организатора.") { m.logout() }
            }.foregroundStyle(Color.danger)
          }
        case 1:
          Toggle(
            "Уведомления на Mac",
            isOn: Binding(
              get: { m.prefs.b("notify") },
              set: { v in
                if v {
                  Task {
                    let yes =
                      (try? await UNUserNotificationCenter.current().requestAuthorization(options: [
                        .alert, .sound,
                      ])) ?? false
                    if !yes { m.hint("Разрешите уведомления в настройках macOS") }
                    m.pref("notify", yes)
                  }
                } else {
                  m.pref("notify", false)
                }
              })
          ).line()
          toggle("Звук", "sound", true)
        case 2:
          toggle("Вместе", "together")
          Text(
            "Когда оба участника открыли личный чат, движения видны на линии над полем ввода. Координаты не сохраняются."
          ).foregroundStyle(Color.muted)
          toggle("Показывать «печатает…»", "typing", true)
        case 3:
          StyleEditor()
          toggle("Компактный список чатов", "compact")
          toggle("Анимации", "motion", true)
          Toggle(
            "Сообщения с дождём",
            isOn: Binding(get: { m.baseStyle.b("rainEffect") }, set: { m.style("rainEffect", $0) }))
          Text(
            "В меню «+» появится текст с анимацией капель. Участники, у которых эффект выключен, увидят обычный текст."
          ).font(.system(size: 13)).foregroundStyle(Color.muted)
          Button("Сочетания клавиш     ⌘/") { m.modal = "keys" }.foregroundStyle(m.accent)
        case 5: devices
        case 6:
          Text("Файлы хранятся на Mac организатора. До 50 МБ на файл.")
          Text("В очереди · \(m.queue.count)")
          Button("Очистить черновики") {
            if confirm("Очистить черновики?", "Только на этом Mac.") {
              m.drafts = [:]
              m.persist()
            }
          }.foregroundStyle(m.accent)
          if m.hosting {
            Text(m.storage.path).textSelection(.enabled).font(.system(size: 14)).foregroundStyle(
              Color.muted)
            Button("Создать резервную копию…") { m.backup(false) }.foregroundStyle(m.accent)
            Button("Восстановить в отдельную папку…") { m.backup(true) }.foregroundStyle(m.accent)
          }
        case 7: network
        default:
          VStack(spacing: 28) {
            Button {
              about.toggle()
            } label: {
              Logo(width: 238)
            }
            Text(about ? "Хрен с ним" : "ХСН · LAN 1.3").font(.title.bold())
            Text("Остальное — хрен с ним.").foregroundStyle(Color.muted)
          }.frame(maxWidth: .infinity).padding(.top, 86)
        }
      }.padding(26).frame(maxWidth: 720, alignment: .leading).frame(maxWidth: .infinity)
    }.toggleStyle(.switch).onAppear {
      name = m.user(m.me).s("name")
    }
  }
  func toggle(_ label: String, _ k: String, _ def: Bool = false) -> some View {
    HStack {
      Text(label)
      Spacer()
      Toggle("", isOn: Binding(get: { m.prefs[k] as? Bool ?? def }, set: { m.pref(k, $0) }))
        .labelsHidden().accessibilityLabel(label)
    }.line()
  }
  @State var recovery = ""
  var devices: some View {
    Group {
      Text(
        "Для привязки выберите «У меня есть профиль» на втором устройстве. Перед подтверждением сверьте код."
      ).foregroundStyle(Color.muted)
      if m.me != m.state.s("owner") {
        Text(
          "Сохраните одноразовый код до выхода с последнего устройства. Новый код заменит старый. Без кода доступ может вернуть организатор после личной проверки."
        ).font(.system(size: 14)).foregroundStyle(Color.muted)
        Button("Получить код восстановления") {
          m.action("recovery") { recovery = $0.s("recovery") }
        }.foregroundStyle(m.accent)
        if !recovery.isEmpty {
          Text(recovery).textSelection(.enabled).font(.system(size: 14, design: .monospaced))
        }
      }
      ForEach(m.state.list("devices"), id: \.id) { d in
        HStack {
          Image(systemName: "laptopcomputer")
          Text(m.user(d.s("uid")).s("name") + " · " + d.s("label"))
          Spacer()
          if d.id == m.state.s("device") {
            Text("Этот Mac").foregroundStyle(Color.muted)
          } else if !d.b("host") {
            Button("Отозвать") {
              if confirm("Завершить сессию?", "Для повторного входа потребуется другое устройство, сохранённый код или помощь организатора.") {
                m.action("revoke", ["id": d.id])
              }
            }.foregroundStyle(Color.danger)
          }
        }.line()
      }
    }
  }
  var network: some View {
    Group {
      Text(m.space).font(.title.bold())
      Text(m.base).textSelection(.enabled)
      Text("API v1 · WebSocket · " + m.status + " · " + m.last)
      if m.base.hasPrefix("http:") {
        Text("Тестовая сеть · без шифрования. Данные и сессии могут быть перехвачены.")
          .foregroundStyle(Color.danger)
      }
      HStack {
        Button("Показать QR") { m.modal = "invite" }
        Spacer()
        Button("Копировать ссылку") { copyText(m.base + "/") }
        Spacer()
        Button("Проверить соединение") { m.connect() }
      }.foregroundStyle(m.accent).line()
      Text(
        "Спящий или выключенный Mac недоступен. Проверьте разрешение локальной сети, firewall, VLAN, VPN и изоляцию клиентов гостевой Wi-Fi. Закрепите адрес в DHCP."
      ).foregroundStyle(Color.muted)
      if m.hosting {
        Text(m.netID + " · порт " + m.port)
        Toggle("Не давать Mac засыпать во время теста", isOn: $m.prevent).onChange(of: m.prevent) {
          _, _ in m.setSleep()
        }
        Button("Создать резервную копию…") { m.backup(false) }.foregroundStyle(m.accent)
        Button("Сменить сеть или порт") {
          if confirm("Перезапустить сервер?", "В сети \(m.online) чел. Понадобится новая ссылка.") {
            m.stop()
            m.adapters = Adapter.all
            m.page = "create"
          }
        }.foregroundStyle(m.accent)
        Button("Остановить сервер") { m.logout() }.foregroundStyle(Color.danger)
      }
    }
  }
  func photo() {
    guard let url = pick(), let image = NSImage(contentsOf: url) else { return }
    let dst = NSImage(size: NSSize(width: 192, height: 192))
    let w = min(image.size.width, image.size.height)
    dst.lockFocus()
    image.draw(
      in: NSRect(x: 0, y: 0, width: 192, height: 192),
      from: NSRect(
        x: (image.size.width - w) / 2, y: (image.size.height - w) / 2, width: w, height: w),
      operation: .copy, fraction: 1)
    dst.unlockFocus()
    if let d = dst.tiffRepresentation,
      let jpg = NSBitmapImageRep(data: d)?.representation(
        using: .jpeg, properties: [.compressionFactor: 0.75])
    {
      m.pref("avatar", "data:image/jpeg;base64," + jpg.base64EncodedString())
    }
  }
}
struct Modals: View {
  @EnvironmentObject var m: Model
  @State var text = ""
  var body: some View {
    VStack(alignment: .leading, spacing: 15) {
      HStack {
        Text(title).font(.system(size: 20, weight: .bold)).lineLimit(1)
        Spacer()
        Icon("xmark", "Закрыть  Esc") { m.modal = "" }.foregroundStyle(Color.muted)
      }
      switch m.modal {
      case "invite": Invite()
      case "new", "group": ChatCreator(group: m.modal == "group")
      case "info": ChatDetails()
      case "keys": KeyGuide()
      case "quote": QuotePicker()
      case "style":
        Text("Только для вас · " + m.title(m.current)).font(.system(size: 13)).foregroundStyle(
          Color.muted
        ).lineLimit(1)
        StyleEditor(forChat: true).toggleStyle(.switch).padding(.horizontal, 1)
          .frame(maxHeight: 548)
      case "stickers":
        PackSelector()
        ScrollView { StickerGrid(side: 127).frame(maxWidth: .infinity) }.frame(maxHeight: 392)
        Text("Нажмите на стикер, чтобы отправить").foregroundStyle(Color.muted).font(
          .system(size: 13))
      case "rain":
        if let message = m.timeline.first(where: { $0.seq == m.rainSeq }) {
          RainView(value: message.s("text"))
        }
      case "rain-new":
        RainView(value: text.isEmpty ? "Ваш текст" : text)
        TextField("Короткое сообщение", text: $text).field()
        Big("Отправить") {
          m.send(["text": text, "rain": true])
          m.modal = ""
        }.disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      case "poll": PollComposer()
      case "tasks": TaskListComposer()
      case "gallery": MediaGallery(room: m.room)
      case "collection":
        TextField("Название", text: $text).field()
        Big("Создать") {
          let title = text.trimmingCharacters(in: .whitespacesAndNewlines)
          if title.isEmpty { return }
          if !m.collections.contains(title) { m.pref("collections", m.collections + [title]) }
          m.modal = ""
        }
      default: EmptyView()
      }
    }.padding(22).frame(width: m.modal == "gallery" ? 600 : m.modal == "style" ? 530 : ["poll", "tasks"].contains(m.modal) ? 502 : 448)
      .background(Color.sidebar, in: RoundedRectangle(cornerRadius: 22))
      .overlay { RoundedRectangle(cornerRadius: 22).strokeBorder(Color.divider) }
      .compositingGroup().shadow(color: .black.opacity(0.3), radius: 32, y: 12).onExitCommand {
        m.modal = ""
      }
  }
  var title: String {
    [
      "invite": "Пригласить в пространство", "new": "Новый чат", "group": "Новый чат",
      "style": "Оформление чата", "keys": "Сочетания клавиш", "info": m.title(m.current),
      "gallery": "Вложения", "stickers": "Стикеры", "rain": "Текст с дождём",
      "rain-new": "Текст с дождём",
      "collection": "Новая подборка", "poll": "Новый опрос", "quote":"Цитировать", "tasks": "Кто берёт?",
    ][m.modal] ?? ""
  }

}
