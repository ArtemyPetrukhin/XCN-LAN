import SwiftUI

struct Swatches: View {
  let selected: String
  var neutral = false
  let choose: (String) -> Void
  private let names = ["Зелёный","Мятный","Синий","Фиолетовый","Красный","Оранжевый","Розовый","Серый"]
  var body: some View {
    HStack(spacing: 9) {
      ForEach(neutral ? palette + ["#ababba"] : palette, id: \.self) { x in
        let label = names[palette.firstIndex(of: x) ?? 7]
        Button {
          choose(x)
        } label: {
          Circle().fill(Color(hex: x)).frame(width: 28, height: 28).overlay {
            if x == selected { Image(systemName: "checkmark").bold().foregroundColor(.black) }
          }
        }.accessibilityLabel(label).help(label)
          .accessibilityAddTraits(x == selected ? .isSelected : [])
      }
    }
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
            if m.user(m.me).s("avatar").isEmpty {
              Avatar(uid: m.me, size: 80)
            } else {
              Button { m.editPortrait() } label: {
                Avatar(uid: m.me, size: 80).overlay(alignment: .bottomTrailing) {
                  Image(systemName: "pencil").font(.system(size: 15, weight: .bold))
                    .foregroundStyle(Color.onAccent).frame(width: 26, height: 26)
                    .background(m.accent, in: Circle())
                    .overlay(Circle().stroke(Color.canvas, lineWidth: 2))
                }
              }.help("Изменить кадр").accessibilityLabel("Изменить кадр")
            }
            VStack(alignment: .leading, spacing: 12) {
              Button("Выбрать фото") { m.pickPortrait() }.foregroundStyle(m.accent)
              if m.state.i("avatarAPI") > 0 && !m.user(m.me).s("avatar").isEmpty {
                Button("Удалить фото") {
                  let previous = m.user(m.me).s("avatarVersion")
                  if confirm("Удалить фото профиля?", "Во всех чатах вместо фотографии появятся ваши инициалы.") {
                    Task {
                      do { try await m.setAvatar("", previous: previous) }
                      catch { m.hint(m.describe(error)) }
                    }
                  }
                }.foregroundStyle(Color.danger)
              }
            }
          }
          TextField("Имя", text: $name).field()
          Text("@" + m.user(m.me).s("nick")).foregroundStyle(Color.muted)
          Button("Сохранить") {
            m.action("profile", ["name": name]) { _ in m.hint("Профиль обновлён") }
          }.foregroundStyle(m.accent)
          if !m.hosting {
            Button("Выйти") {
              if confirm("Выйти из профиля?", m.withMediaWarning("Черновики и очередь на этом Mac будут удалены. Перед выходом с последнего устройства сохраните код в разделе «Устройства». Без кода потребуется личная проверка у организатора.")) { m.logout() }
            }.foregroundStyle(Color.danger)
          }
        case 1:
          ProfileAlertSettings()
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
        case 5: DeviceSettings().id(m.state.s("device"))
        case 6:
          Text("Файлы хранятся на Mac организатора. До 50 МБ на файл.")
          if !m.transfers.isEmpty {
            Text("Загрузки на этом Mac").font(.headline)
            ForEach(m.transfers, id: \.key) { item in
              TransferBar(item: item, overview: true)
            }
            Text("Оставьте приложение открытым до завершения загрузки.")
              .font(.system(size: 13)).foregroundStyle(Color.muted)
          }
          if !m.uploadCancellations.isEmpty {
            VStack(alignment: .leading, spacing: 9) {
              Label("Отмена загрузок · \(m.uploadCancellations.count)", systemImage: "icloud.slash")
                .font(.headline)
              if m.state.i("uploadAPI") >= 1 {
                Text("Сервер ещё не подтвердил удаление файлов. При подключении повторим запрос.")
                  .font(.system(size: 13)).foregroundStyle(Color.muted)
                Button { m.resumeCleanup() } label: {
                  Label(m.cleanupInFlight.isEmpty ? "Повторить отмену" : "Ждём ответа…",
                    systemImage: "arrow.clockwise")
                }.foregroundStyle(m.accent).disabled(!m.cleanupInFlight.isEmpty)
              } else {
                Text("Для отмены загрузок обновите приложение организатора.")
                  .font(.system(size: 13)).foregroundStyle(Color.muted)
              }
            }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
              .background(Color.surface, in: RoundedRectangle(cornerRadius: 16))
          }
          Text("В очереди · \(m.queue.count)")
          if m.cacheWriteFailed {
            Text("Не удалось сохранить очередь на Mac. Не закрывайте приложение.")
              .foregroundStyle(Color.danger)
          }
          ForEach(m.queue, id: \.selfKey) { item in
            PendingMessage(item: item, overview: true)
          }
          Button("Очистить черновики") {
            if confirm("Очистить черновики?", "Только на этом Mac.") {
              m.drafts = [:]
              m.edits = [:]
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
            }.accessibilityLabel(about ? "Показать версию" : "Показать расшифровку ХСН")
            let info = Bundle.main.infoDictionary
            let version = info?["CFBundleShortVersionString"] as? String ?? ""
            let build = info?["CFBundleVersion"] as? String ?? ""
            Text(about ? "Хрен с ним" : "ХСН · LAN \(version)").font(.title.bold())
            if !build.isEmpty {
              Text("Сборка \(build) · macOS").font(.callout).foregroundStyle(Color.muted)
                .textSelection(.enabled)
            }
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
  var network: some View {
    Group {
      Text(m.space).font(.title.bold())
      Text(m.base).textSelection(.enabled)
      Text("API v1 · WebSocket · " + m.status + " · " + m.last)
      if !m.connectionDetail.isEmpty {
        Text(m.connectionDetail).font(.system(size: 13)).foregroundStyle(Color.muted)
      }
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
          if confirm("Перезапустить сервер?", m.withMediaWarning("В сети \(m.online) чел. Понадобится новая ссылка.")) {
            m.stop()
            m.adapters = Adapter.all
            m.page = "create"
          }
        }.foregroundStyle(m.accent)
        Button("Остановить сервер") { m.logout() }.foregroundStyle(Color.danger)
      }
    }
  }
}
struct Modals: View {
  @EnvironmentObject var m: Model
  @State var text = ""
  var body: some View {
    VStack(alignment: .leading, spacing: 15) {
      HStack {
        Text(title).font(.system(size: 20, weight: .bold)).lineLimit(1).fixedSize()
        if m.modal == "calendar", let browser = m.dateBrowser {
          let summary = browser.summary(m)
          if !summary.isEmpty {
            Text(summary).font(.system(size:12, weight:.medium)).foregroundStyle(Color.muted)
              .lineLimit(1).help(summary)
          }
        }
        Spacer()
        Icon("xmark", "Закрыть  Esc") { m.modal = "" }.foregroundStyle(Color.muted)
      }
      switch m.modal {
      case "invite", "inviteDevice": Invite()
      case "new", "group": ChatCreator(group: m.modal == "group")
      case "info": ChatDetails()
      case "attachments":
        if let review = m.uploadReview { AttachmentReview(review).id(review.id) }
      case "forward":
        if let session = m.forwarding { ForwardSheet(session: session).id(session.id) }
      case "leaveGroup": GroupLeave(initial: m.current).id(m.room)
      case "groupProfile": GroupEditor(initial: m.current)
      case "portrait":
        if let draft = m.portraitDraft { PortraitEditor(draft: draft).id(draft.id) }
      case "keys": KeyGuide()
      case "quote": QuotePicker()
      case "compareEdit": EditComparison()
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
      case "calendar":
        if let picker = m.dateBrowser { DaySearchPanel(picker: picker).id(picker.id) }
      case "agenda": ScheduleOverview()
      case "scheduled":
        if let session = m.scheduling { SchedulePanel(session:session).id(session.id) }
      case "tasks": TaskListComposer()
      case "gallery": MediaGallery(room: m.room)
      case "collection":
        if let editor = m.collectionEditor { CollectionEditor(editor).id(editor.id) }
      default: EmptyView()
      }
    }.padding(22).frame(width: m.modal == "gallery" ? 600 : m.modal == "style" ? 530 : ["poll", "tasks", "scheduled"].contains(m.modal) ? 502 : 448)
      .background(Color.sidebar, in: RoundedRectangle(cornerRadius: 22))
      .overlay { RoundedRectangle(cornerRadius: 22).strokeBorder(Color.divider) }
      .compositingGroup().shadow(color: .black.opacity(0.3), radius: 32, y: 12).onExitCommand {
        m.modal = ""
      }
  }
  var title: String {
    [
      "calendar": "Поиск по дате",
      "agenda": "Расписание отправок",
      "scheduled": m.scheduling?.creating == true ? "Отправить позже" : "Запланированные",
      "invite": "Пригласить в пространство", "inviteDevice": "Подключить устройство", "new": "Новый чат", "group": "Новый чат",
      "attachments": "Вложения", "forward": "Переслать", "leaveGroup": "Выйти из группы?", "groupProfile": "Изменить группу", "style": "Оформление чата", "keys": "Сочетания клавиш", "info": m.canEditGroup(m.current) || !m.current.s("tone").isEmpty || !m.current.s("about").isEmpty ? "О группе" : m.title(m.current),
      "portrait": "Фото профиля", "gallery": "Вложения", "stickers": "Стикеры", "rain": "Текст с дождём",
      "rain-new": "Текст с дождём", "compareEdit": "Две версии сообщения",
      "collection": m.collectionEditor?.original.isEmpty == false ? "Изменить подборку" : "Новая подборка", "poll": "Новый опрос", "quote":"Цитировать", "tasks": "Кто берёт?",
    ][m.modal] ?? ""
  }

}
