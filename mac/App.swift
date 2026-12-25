import AppKit
import SwiftUI
import UserNotifications

@main @MainActor
final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, UNUserNotificationCenterDelegate
{
  static let delegate = App()
  let m = Model()
  var window: NSWindow!
  var icon: NSStatusItem!
  static func main() {
    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    app.delegate = delegate
    app.run()
  }
  func applicationDidFinishLaunching(_ notification: Notification) {
    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1280, height: 792),
      styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false
    )
    window.title = "ХСН"
    window.titleVisibility = .hidden
    window.isReleasedWhenClosed = false
    window.delegate = self
    window.appearance = NSAppearance(named: .darkAqua)
    window.contentView = NSHostingView(rootView: Root().environmentObject(m))
    window.minSize = NSSize(width: 735, height: 530)
    window.center()
    let menu = NSMenu()
    let file = NSMenu(title: "ХСН")
    menu.addItem(withTitle: "ХСН", action: nil, keyEquivalent: "").submenu = file
    file.addItem(withTitle: "Настройки…", action: #selector(prefs), keyEquivalent: ",").target =
      self
    file.addItem(withTitle: "Новый чат", action: #selector(newChat), keyEquivalent: "n").target =
      self
    file.addItem(withTitle: "Поиск", action: #selector(search), keyEquivalent: "k").target = self
    file.addItem(
      withTitle: "Закрыть окно", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    file.addItem(.separator())
    file.addItem(
      withTitle: "Выйти из ХСН", action: #selector(NSApp.terminate(_:)), keyEquivalent: "q")
    let edit = NSMenu(title: "Правка")
    menu.addItem(withTitle: "Правка", action: nil, keyEquivalent: "").submenu = edit
    for (title, key, sel) in [
      ("Отменить", "z", "undo:"), ("Вырезать", "x", "cut:"), ("Копировать", "c", "copy:"),
      ("Вставить", "v", "paste:"), ("Выбрать всё", "a", "selectAll:"),
    ] { edit.addItem(withTitle: title, action: NSSelectorFromString(sel), keyEquivalent: key) }
    let conversation = NSMenu(title: "Чат")
    menu.addItem(withTitle: "Чат", action: nil, keyEquivalent: "").submenu = conversation
    for action in shortcuts {
      let item = conversation.addItem(
        withTitle: action.title, action: #selector(shortcut(_:)), keyEquivalent: action.key)
      item.target = self
      item.keyEquivalentModifierMask = action.modifiers
      item.tag = Int(action.code)
    }
    NSApp.mainMenu = menu
    icon = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    if let logo = NSImage(named: "symbol-green") {
      logo.size = NSSize(width: 28, height: 11)
      icon.button?.image = logo
    } else {
      icon.button?.title = "ХСН"
    }
    let status = NSMenu()
    status.addItem(withTitle: "Открыть ХСН", action: #selector(front), keyEquivalent: "").target =
      self
    status.addItem(withTitle: "Локальная сеть", action: #selector(network), keyEquivalent: "")
      .target = self
    status.addItem(
      withTitle: "Выйти из ХСН", action: #selector(NSApp.terminate(_:)), keyEquivalent: "")
    icon.menu = status
    UNUserNotificationCenter.current().delegate = self
    NSEvent.addLocalMonitorForEvents(matching: [.rightMouseDown, .keyDown]) { [weak self] event in
      guard let self, event.window == self.window, self.m.page == "chat" else { return event }
      if event.type == .rightMouseDown {
        guard self.m.hoveredSeq != 0 && self.m.modal.isEmpty else { return event }
        self.m.menuSeq = self.m.hoveredSeq
        return nil
      }
      if MentionKeys.shared.consume(event) { return nil }
      if self.handle(
        event.keyCode, event.modifierFlags.intersection([.command, .option, .shift, .control]))
      {
        return nil
      }
      if event.modifierFlags.contains(.command), event.keyCode == 9, self.m.writing,
        !self.m.room.isEmpty, self.m.modal.isEmpty
      {
        if let f = (NSPasteboard.general.readObjects(forClasses: [NSURL.self]) as? [URL])?.first,
          f.isFileURL
        {
          self.m.upload(f)
          return nil
        }
        if let im = NSImage(pasteboard: .general), let d = im.tiffRepresentation,
          let png = NSBitmapImageRep(data: d)?.representation(using: .png, properties: [:])
        {
          let dest = FileManager.default.temporaryDirectory.appendingPathComponent(
            UUID().uuidString + ".png")
          do {
            try png.write(to: dest)
            self.m.upload(dest)
          } catch { self.m.hint("Не удалось вставить изображение") }
          return nil
        }
      }
      return event
    }
    front()
    m.start()
  }
  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) { completionHandler([.banner, .sound]) }
  @objc func front() {
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }
  @objc func network() {
    front()
    if m.page == "chat" {
      m.navigate(3)
      m.panel = "7"
    }
  }
  @objc func prefs() {
    front()
    if m.page == "chat" {
      m.navigate(3)
      m.panel = "3"
    }
  }
  @objc func newChat() {
    front()
    if m.page == "chat" { m.modal = "new" }
  }
  @objc func search() {
    front()
    if m.page == "chat" {
      if m.tab != 0 { m.navigate(0) }
      m.searchThread = false
      m.focusSearch = true
    }
  }
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool
  {
    front()
    return true
  }
  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    if m.hosting
      && !confirm(
        "Выйти и остановить сервер?",
        "В сети \(m.online) чел. Чат будет недоступен до следующего запуска.")
    {
      return .terminateCancel
    }
    m.stop(false)
    return .terminateNow
  }
  func windowDidBecomeKey(_ notification: Notification) {
    m.emit("open")
    if m.page == "chat" { m.sync() }
  }
  func windowDidResignKey(_ notification: Notification) {
    m.socket?.send(.string(#"{"op":"open","room":""}"#)) { _ in }
  }
  func applicationDidBecomeActive(_ notification: Notification) {
    if m.page == "chat" {
      if m.status == "В сети" {
        m.emit("open")
        m.sync()
      } else {
        m.connect()
      }
    }
  }
  func applicationDidResignActive(_ notification: Notification) { m.emit("open") }
}
extension Color {
  init(hex: String) {
    let n = Int(hex.replacingOccurrences(of: "#", with: ""), radix: 16) ?? 0
    self.init(
      .sRGB, red: Double(n >> 16 & 255) / 255, green: Double(n >> 8 & 255) / 255,
      blue: Double(n & 255) / 255)
  }
  static func themed(_ dark: String, _ light: String) -> Color {
    Color(
      nsColor: NSColor(name: nil) { ap in
        NSColor(Color(hex: ap.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? dark : light))
      })
  }
  static let canvas = themed("0D0D11", "F6F6F4"), graphite = Color(hex: "111315"),
    sidebar = themed("19191E", "FFFFFF"), surface = themed("25252C", "EAEAEC"),
    selected = themed("34343D", "E1E1E6"), outgoing = themed("393941", "DEDEE4"),
    text = themed("F5F5F7", "17181A"), muted = themed("B3B3BC", "565660"),
    accent = themed("1ED760", "176D50"), onAccent = themed("07150C", "FFFFFF"),
    mint = Color(hex: "83B9A5"), danger = themed("FF777D", "BA292F"),
    divider = Color.text.opacity(0.09)
}
let palette = ["#1ed760", "#83b9a5", "#51b4ff", "#b675ff", "#ff727c", "#ff983c", "#ff64ac"]
extension Model {
  var accent: Color {
    designInk(prefs.s("accent"))
  }
  var fontSize: Double { Double(max(13, min(23, prefs.i("size") == 0 ? 15 : prefs.i("size")))) }
}
struct Logo: View {
  @EnvironmentObject var m: Model
  @Environment(\.colorScheme) var scheme
  var width: CGFloat = 104
  var body: some View {
    let variant =
      scheme == .light ? "graphite" : m.prefs.s("accent") == palette[1] ? "mint" : "green"
    Image(nsImage: NSImage(named: "wordmark-" + variant) ?? NSImage()).resizable().aspectRatio(
      1318 / 279, contentMode: .fit
    ).frame(width: width).accessibilityLabel("ХСН")
  }
}
struct Icon: View {
  @State private var hover = false
  let name: String, label: String, action: () -> Void
  init(_ name: String, _ label: String, _ action: @escaping () -> Void) {
    self.name = name
    self.label = label
    self.action = action
  }
  var body: some View {
    Button(action: action) {
      Image(systemName: name).font(.system(size: 17, weight: .medium)).frame(width: 32, height: 32)
        .background(Color.text.opacity(hover ? 0.085 : 0), in: Circle())
        .contentShape(Rectangle())
    }.onHover { hover = $0 }.help(label).accessibilityLabel(label)
  }
}
struct Big: View {
  @EnvironmentObject var m: Model
  let title: String, outline: Bool, action: () -> Void
  init(_ t: String, _ o: Bool = false, _ a: @escaping () -> Void) {
    title = t
    outline = o
    action = a
  }
  var body: some View {
    Button(action: action) {
      Text(title).font(.system(size: 15, weight: .semibold)).frame(
        maxWidth: .infinity, minHeight: 44
      )
      .foregroundStyle(outline ? Color.text : .onAccent).background(
        outline ? Color.clear : m.accent, in: Capsule()
      ).overlay(Capsule().strokeBorder(outline ? Color.text : .clear, lineWidth: 1.5))
      .contentShape(Capsule())
    }
  }
}
extension View {
  func field() -> some View {
    self.textFieldStyle(.plain).font(.system(size: 14)).padding(.horizontal, 13).frame(height: 39)
      .background(Color.surface, in: RoundedRectangle(cornerRadius: 11))
  }
  func heading() -> some View {
    self.font(.system(size: 22, weight: .bold)).frame(maxWidth: .infinity, alignment: .leading)
  }
  func line() -> some View {
    self.padding(.vertical, 11).frame(maxWidth: .infinity, alignment: .leading).overlay(
      alignment: .bottom
    ) { Color.divider.frame(height: 1) }
  }
}
struct Root: View {
  @EnvironmentObject var m: Model
  @Environment(\.accessibilityReduceMotion) var reduce
  var body: some View {
    ZStack {
      Color.canvas.ignoresSafeArea()
      if m.page == "chat" { Workspace().disabled(!m.modal.isEmpty) }
      else {
        Login()
          .modifier(ChatMotion(fx:MotionFX(kind:"aurora",speed:1,amount:4),enabled:m.page == "start"))
          .background(m.page == "start" ? Color.graphite : Color.canvas)
      }
      if !m.modal.isEmpty {
        Color.black.opacity(0.55).ignoresSafeArea().onTapGesture { m.modal = "" }
        Modals().id(m.modal).padding(22)
      }
    }.frame(maxWidth: .infinity, maxHeight: .infinity).overlay(alignment: .top) {
      if !m.notice.isEmpty {
        Button(m.notice) { m.notice = "" }.padding(13).background(Color.selected, in: Capsule())
          .padding(12).shadow(radius: 6)
      }
    }.font(.system(size: 14)).foregroundStyle(Color.text).buttonStyle(.plain).tint(m.accent)
      .environment(
        \.colorScheme,
        m.prefs["theme"] as? Int == 0
          ? .light
          : m.prefs.i("theme") == 2
            ? (NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
              ? .dark : .light) : .dark
      )
      .transaction {
        if reduce || m.prefs["motion"] as? Bool == false { $0.disablesAnimations = true }
      }
  }
}
struct Login: View {
  @EnvironmentObject var m: Model
  @State var name = ""
  @State var nick = ""
  @State var space = ""
  @State var address = ""
  @State var link = false
  @State var recovery = ""
  @State var assisted = false
  @State var useCode = false
  var body: some View {
    GeometryReader { g in
      ScrollView {
        VStack(spacing: 17) {
          Logo(width: m.page == "create" ? 210 : 260).padding(.bottom, 10)
          if ["start", "profile", "join"].contains(m.page) {
            Label("Закрытый чат для своих", systemImage: "lock.fill")
              .font(.system(size: 12, weight: .medium)).foregroundStyle(m.accent)
              .padding(.horizontal, 12).padding(.vertical, 6).background(m.accent.opacity(0.1), in: Capsule())
          }
          if m.page == "start" {
            Text("Вход в ХСН").font(.system(size: 34, weight: .bold)).padding(.bottom, 12)
            Big(m.exists ? "Запустить пространство" : "Создать пространство") {
              m.page = "create"
              link = false
              m.adapters = Adapter.all
            }
            HStack(spacing: 14) {
              Color.muted.opacity(0.4).frame(height: 1)
              Text("или").foregroundStyle(Color.muted)
              Color.muted.opacity(0.4).frame(height: 1)
            }
            Big("Подключиться", true) {
              m.page = "join"
              m.bonjour.browse()
            }
          } else if m.page == "create" {
            create
          } else if m.page == "claim" {
            Text(assisted ? "Вернуть доступ" : "Сверьте код").font(.title.bold())
            Text(m.code).font(.system(size: 40, weight: .bold, design: .monospaced))
            Text(
              assisted ? "Лично покажите этот код организатору в течение трёх минут. Он введёт его на своём Mac. После входа остальные сеансы завершатся."
                : link && recovery.isEmpty ? "Подтвердите привязку на своём устройстве в течение трёх минут"
                : "Попросите организатора принять заявку в течение трёх минут"
            ).multilineTextAlignment(.center).foregroundStyle(Color.muted)
            if !link { Text("Хрен кто зайдёт без спроса.").font(.callout) }
          } else if m.page == "profile" {
            Text(m.space).font(.title.bold())
            profile
            if m.base.hasPrefix("http:") { warning }
            Big(link ? (useCode ? "Войти по коду" : "Запросить привязку") : "Продолжить") {
              assisted = false
              m.join(name, nick, link, recovery)
            }.disabled(useCode && recovery.isEmpty)
            if link {
              Big("Восстановить через организатора", true) {
                guard !nick.trimmingCharacters(in: .whitespaces).isEmpty else { m.hint("Введите прежний ник"); return }
                assisted = true
                recovery = ""
                useCode = false
                m.join("", nick, true, "", true)
              }
              Button(useCode ? "У меня есть активное устройство" : "У меня есть сохранённый код") {
                useCode.toggle()
                recovery = ""
              }.foregroundStyle(m.accent)
            }
            Button(link ? "Новый участник" : "У меня есть профиль") {
              link.toggle()
              useCode = false
              assisted = false
              recovery = ""
            }.foregroundStyle(m.accent)
          } else if !m.status.isEmpty {
            Text(m.status).font(.title.bold())
            Text(m.base)
            Big("Проверить соединение") { m.connect() }
          } else {
            Text("Подключиться").font(.title.bold())
            ForEach(m.bonjour.entries.keys.sorted(), id: \.self) { k in
              Button {
                m.discover(m.bonjour.entries[k] ?? "")
              } label: {
                Label(k, systemImage: "network").line()
              }
            }
            TextField("Адрес или ссылка", text: $address).field().onSubmit { m.discover(address) }
            Big("Продолжить") { m.discover(address) }
            Text("Если Bonjour недоступен, вставьте ссылку организатора.").font(.system(size: 14))
              .foregroundStyle(Color.muted)
          }
          if m.page != "start" {
            Button("Назад") { m.stop(false) }.disabled(m.working).foregroundStyle(m.accent)
          }
          Text(m.page == "start" ? "Интернет лёг? Хрен с ним. Свои на связи." : "Остальное — хрен с ним.").foregroundStyle(Color.muted).padding(.top, 10)
        }.frame(width: m.page == "create" ? 480 : 386).padding(.vertical, 32).frame(
          maxWidth: .infinity
        ).frame(minHeight: g.size.height)
      }
    }
  }
  var profile: some View {
    Group {
      if !link { TextField("Имя", text: $name).field() }
      TextField("Ник", text: $nick).field()
      if link {
        if useCode {
          SecureField("Сохранённый код восстановления", text: $recovery).field()
        } else {
          Text("Есть доступ к старому устройству? Подтвердите привязку на нём. Если доступа нет, запросите восстановление у организатора.")
            .font(.callout).foregroundStyle(Color.muted).multilineTextAlignment(.center)
        }
      }
    }
  }
  var warning: some View {
    Text(
      "Тестовая сеть · без шифрования\nДанные и сессии могут быть перехвачены. Используйте изолированную LAN и тестовые данные."
    ).multilineTextAlignment(.center).font(.system(size: 14)).foregroundStyle(Color.muted)
      .fixedSize(horizontal: false, vertical: true)
  }
  var create: some View {
    Group {
      if !m.exists {
        TextField("Название пространства", text: $space).field()
        profile
      }
      HStack {
        Picker("Сеть", selection: $m.netID) { ForEach(m.adapters) { a in Text(a.label).tag(a.id) } }
          .labelsHidden().frame(maxWidth: .infinity)
        TextField("Порт", text: $m.port).field().frame(width: 92)
        Icon("arrow.clockwise", "Обновить") {
          m.adapters = Adapter.all
          m.netID = m.adapters.first?.id ?? ""
        }
      }
      if m.adapters.isEmpty {
        Text("Подключите Wi-Fi или Ethernet с частным IPv4.").foregroundStyle(Color.danger)
      }
      Toggle("Разрешить тестовый HTTP в доверенной сети", isOn: $m.pilot).toggleStyle(.switch)
      if m.pilot {
        warning
      } else {
        TextField("Имя узла TLS", text: $m.domain).field()
        HStack {
          Button(m.cert.isEmpty ? "Сертификат PEM" : "Сертификат ✓") {
            if let f = pick() { m.cert = f.path }
          }
          Spacer()
          Button(m.keyPath.isEmpty ? "Закрытый ключ PEM" : "Ключ ✓") {
            if let f = pick() { m.keyPath = f.path }
          }
        }.foregroundStyle(m.accent)
      }
      Toggle("Не давать Mac засыпать во время теста", isOn: $m.prevent).toggleStyle(.switch)
      Big(m.exists ? "Запустить" : "Создать пространство") {
        Task { await m.launch(name, nick, space) }
      }.disabled(m.working)
      Button("Проверить и восстановить копию отдельно") { m.backup(true) }.foregroundStyle(
        Color.muted
      ).font(.system(size: 14))
    }
  }
}
