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
        if let files = NSPasteboard.general.readObjects(forClasses: [NSURL.self],
          options: [.urlReadingFileURLsOnly: true]) as? [URL], !files.isEmpty
        {
          self.m.attachFiles(files)
          return nil
        }
        if let im = NSImage(pasteboard: .general), let d = im.tiffRepresentation,
          let png = NSBitmapImageRep(data: d)?.representation(using: .png, properties: [:])
        {
          let dest = FileManager.default.temporaryDirectory.appendingPathComponent(
            UUID().uuidString + ".png")
          do {
            try png.write(to: dest)
            self.m.upload(dest, temporaryName: "Изображение.png")
          } catch { self.m.hint("Не удалось вставить изображение") }
          return nil
        }
      }
      return event
    }
    let system = NotificationCenter.default
    for name in [Notification.Name.NSCalendarDayChanged, .NSSystemTimeZoneDidChange, .NSSystemClockDidChange] {
      system.addObserver(self, selector: #selector(refreshCalendar), name: name, object: nil)
    }
    NSWorkspace.shared.notificationCenter.addObserver(
      self, selector: #selector(refreshCalendar), name: NSWorkspace.didWakeNotification, object: nil)
    front()
    m.start()
  }
  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) { completionHandler([.banner, .sound]) }
  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completion: @escaping () -> Void
  ) {
    guard response.actionIdentifier == UNNotificationDefaultActionIdentifier,
      let payload = response.notification.request.content.userInfo as? Obj,
      let alert = MessageAlert(payload: payload)
    else {
      completion()
      return
    }
    Task { @MainActor in
      self.front()
      self.m.followAlert(alert)
      completion()
    }
  }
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
    if m.hosting || !m.pendingMediaWarning.isEmpty {
      let title = m.hosting ? "Выйти и остановить сервер?" : "Выйти из ХСН?"
      let notice = m.hosting ? "В сети \(m.online) чел. Чат будет недоступен до следующего запуска." : ""
      if !confirm(title, m.withMediaWarning(notice)) { return .terminateCancel }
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
  @objc nonisolated private func refreshCalendar(_ note: Notification) {
    Task { @MainActor in
      if ChatClock.refresh(force: true) { m.objectWillChange.send() }
    }
  }
  func applicationDidBecomeActive(_ notification: Notification) {
    if ChatClock.refresh() { m.objectWillChange.send() }
    if m.page == "chat" {
      if m.status == "В сети" {
        m.emit("open")
        m.sync()
      } else {
        m.connect()
      }
    }
  }
  func applicationDidResignActive(_ notification: Notification) {
    m.recording?.background()
    m.emit("open")
  }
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
  let title: String, outline: Bool, icon: String?, action: () -> Void
  init(_ t: String, _ o: Bool = false, icon: String? = nil, _ a: @escaping () -> Void) {
    title = t
    self.icon = icon
    outline = o
    action = a
  }
  var body: some View {
    Button(action: action) {
      HStack(spacing: 9) {
        if let icon {
          Image(systemName: icon).font(.system(size: 16, weight: .medium)).accessibilityHidden(true)
        }
        Text(title).font(.system(size: icon == nil ? 15 : 16, weight: .semibold))
      }.frame(maxWidth: .infinity, minHeight: icon == nil ? 44 : 49)
      .foregroundStyle(outline ? Color.text : .onAccent).background(
        outline ? Color.clear : m.accent, in: Capsule()
      ).overlay(RoundedRectangle(cornerRadius: icon == nil ? 22 : 24.5, style: .circular)
        .strokeBorder(outline ? Color.text : .clear, lineWidth: 1.5))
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
          .background {
            if m.page == "start" {
              RadialGradient(colors: [Color.canvas.opacity(0.73), Color.canvas.opacity(0.36), .clear],
                center: .center, startRadius: 65, endRadius: 455)
                .allowsHitTesting(false)
            }
          }
          .modifier(ChatMotion(fx: MotionFX(kind: "aurora", speed: 1, amount: 4), enabled: m.page == "start"))
          .background(Color.canvas)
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
  @State var link = false
  @State var recovery = ""
  @State var useCode = false
  @State private var suggestedNick = ""
  private func discover(_ target: String, expectedNode: String?) {
    let address = JoinAddress(target)
    let next = address?.suggestedNick ?? ""
    if nick.isEmpty || nick == suggestedNick { nick = next }
    suggestedNick = next
    link = address?.existing == true
    recovery = ""
    useCode = false
    m.discover(target, expectedNode: expectedNode)
  }
  var body: some View {
    GeometryReader { g in
      let compact = g.size.height < 660 && m.page != "start"
      ScrollView {
        VStack(spacing: compact ? 10 : 17) {
          Logo(width: m.page == "start" ? 310 : compact ? 148 : m.page == "create" ? 168 : 225)
            .padding(.bottom, m.page == "start" ? 9 : 0)
          if ["start", "profile", "join"].contains(m.page) &&
            (!compact || m.pendingMessageURL != nil) {
            Label(m.page == "profile" && m.pendingMessageURL != nil ? "Сообщение для участников чата" : "Закрытый чат для своих", systemImage: "lock.fill")
              .font(.system(size: 12, weight: .medium)).foregroundStyle(m.accent)
              .padding(.horizontal, 12).padding(.vertical, 6).background(m.accent.opacity(0.1), in: Capsule())
          }
          if m.page == "start" {
            Text("Вход в ХСН").font(.system(size: 35, weight: .bold)).padding(.bottom, 9)
            VStack(spacing: 9) {
              Big(m.exists ? "Запустить пространство" : "Создать пространство", icon: "desktopcomputer") {
                m.refreshAdapters()
                link = false
                m.page = "create"
              }
              Text(m.exists ? "Открыть чаты, сохранённые на этом Mac" : "Чаты и файлы будут храниться на этом Mac")
                .font(.system(size: 13)).foregroundStyle(Color.muted)
            }
            HStack(spacing: 14) {
              Color.muted.opacity(0.4).frame(height: 1)
              Text("или").foregroundStyle(Color.muted)
              Color.muted.opacity(0.4).frame(height: 1)
            }
            VStack(spacing: 9) {
              Big("Подключиться", true, icon: "qrcode") { m.page = "join" }
              Text("По адресу, QR-коду или через поиск в сети")
                .font(.system(size: 13)).foregroundStyle(Color.muted)
            }
          } else if m.page == "create" {
            HostSetup(space: $space, name: $name, nick: $nick)
          } else if m.page == "claim", let request = m.challenge {
            JoinChallengeView(request: request, link: link, personal: link && recovery.isEmpty)
          } else if m.page == "profile" {
            VStack(spacing: 5) {
              Text(m.space).font(.title.bold()).lineLimit(2).multilineTextAlignment(.center)
              Text(m.base).font(.callout).foregroundStyle(Color.muted).textSelection(.enabled)
            }
            profile.disabled(m.submittingJoin)
            if m.base.hasPrefix("http:") { warning }
            Big(link ? (useCode ? "Войти по коду" : "Запросить привязку") : "Продолжить") {
              m.join(name, nick, link, recovery)
            }.disabled(m.submittingJoin || (useCode && recovery.isEmpty))
            if link {
              Big("Восстановить через организатора", true) {
                guard !nick.trimmingCharacters(in: .whitespaces).isEmpty else { m.hint("Введите прежний ник"); return }
                recovery = ""
                useCode = false
                m.join("", nick, true, "", true)
              }.disabled(m.submittingJoin)
              Button(useCode ? "У меня есть активное устройство" : "У меня есть сохранённый код") {
                useCode.toggle()
                recovery = ""
              }.disabled(m.submittingJoin).foregroundStyle(m.accent)
            }
            Button(link ? "Новый участник" : "У меня есть профиль") {
              if link && nick == suggestedNick { nick = "" }
              else if !link && nick.isEmpty { nick = suggestedNick }
              link.toggle()
              useCode = false
              recovery = ""
            }.disabled(m.submittingJoin).foregroundStyle(m.accent)
          } else if !m.status.isEmpty {
            Text(m.status).font(.title.bold())
            Text(m.base)
            Big("Проверить соединение") { m.connect() }
          } else {
            NearbySpaces(compact: compact, connect: discover)
          }
          if m.page != "start" && m.page != "claim" {
            Button("Назад") { m.stop(false) }.disabled(m.working || m.submittingJoin).foregroundStyle(m.accent)
          }
          if !compact {
            Text(m.page == "start" ? "Интернет лёг? Хрен с ним. Свои на связи." : "Остальное — хрен с ним.")
              .foregroundStyle(Color.muted).padding(.top, 10)
          }
        }.frame(width: m.page == "create" ? 480 : 386).padding(.vertical, compact ? 16 : 32).frame(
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
          SecureField("Код восстановления", text: $recovery).field()
        } else {
          Text(!suggestedNick.isEmpty && nick == suggestedNick
            ? "Проверьте ник из ссылки. Запросите привязку и сверьте коды на двух устройствах."
            : "Есть доступ к старому устройству? Подтвердите привязку на нём. Если доступа нет, запросите восстановление у организатора.")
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
}
