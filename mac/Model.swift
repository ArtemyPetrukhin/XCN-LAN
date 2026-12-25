import SwiftUI
import SystemConfiguration
import UserNotifications

@MainActor final class Model: ObservableObject {
  @Published var page = "start"
  @Published var notice = ""
  @Published var status = ""
  @Published var last = ""
  @Published var base = ""
  @Published var space = ""
  @Published var code = ""
  @Published var adapters = Adapter.all
  @Published var netID = ""
  @Published var port = "8787"
  @Published var pilot = false
  @Published var domain = ""
  @Published var cert = ""
  @Published var keyPath = ""
  @Published var prevent = false
  @Published var state: Obj = [:]
  @Published var messages: [Obj] = []
  @Published var room = ""
  @Published var tab = 0
  @Published var panel = ""
  @Published var modal = ""
  @Published var folder = "all"
  @Published var collection = ""
  @Published var drafts = [String: String]()
  @Published var queue = [Obj]()
  @Published var search = ""
  @Published var typing = ""
  @Published var together = false
  @Published var point = 0.75
  @Published var progress = 0.0
  @Published var working = false
  @Published var uploading = false
  @Published var reply: Obj = [:]
  @Published var discussion = Discussion()
  @Published var quoteText = ""
  @Published var quoteSource: Obj = [:]
  @Published var edit: Obj = [:]
  @Published var focusSearch = false
  var canRestoreWithHost = false
  @Published var editText = ""
  @Published var editingBusy = false
  @Published var composerFocus = 0
  @Published var searchThread = false
  @Published var menuSeq = 0
  @Published var rainSeq = 0
  @Published var selectedPack = UserDefaults.standard.string(forKey: "selectedStickerPack") ?? "law"
  {
    didSet { UserDefaults.standard.set(selectedPack, forKey: "selectedStickerPack") }
  }
  @Published var prefOverrides = Obj()
  var hoveredSeq = 0
  var writing = false
  var finding = false
  var prefTask: Task<Void, Never>?
  var prefQueue = [(String, Any)]()
  var awaitingRoom = ""
  var isCreating = false
  @Published var archived = false
  let bonjour = Bonjour()
  let home: URL
  private var token = "", node = "", hostIP = "", generation = 0, cursor = 0, retry = 0,
    flushing = false, dirty = false, syncing = false, typingAt = Date.distantPast
  var server: Helper?, activity: NSObjectProtocol?, socket: URLSessionWebSocketTask?,
    uploadTask: Task<Void, Never>?
  var monitor: Timer?, pulse: Timer?, connection: Task<Void, Never>?, hintTask: Task<Void, Never>?
  let session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.timeoutIntervalForRequest = 10
    return URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
  }()
  var configURL: URL { home.appendingPathComponent("host.json") }
  var clientURL: URL { home.appendingPathComponent("connection.json") }
  var storage: URL { home.appendingPathComponent("Space") }
  var exists: Bool {
    FileManager.default.fileExists(atPath: storage.appendingPathComponent("space.db").path)
  }
  var hosting: Bool { server?.process.isRunning == true }
  var me: String { state.s("me") }
  var online: Int { users.filter { $0.b("online") }.count }
  var rooms: [Obj] { state.list("rooms") }
  var users: [Obj] { state.list("users") }
  var prefs: Obj { state.obj("settings").merging(prefOverrides) { _, v in v } }
  var current: Obj { chat(room) }
  var cache: URL { home.appendingPathComponent("cache-" + node + "-" + me + ".json") }
  var saved: Bool { room == me }
  var folders: [Obj] {
    let f = prefs.list("folders")
    return f.isEmpty
      ? ["Все", "Личные", "Работа", "Семья"].enumerated().map { i, x in
        [
          "id": ["all", "private", "work", "family"][i], "title": x,
          "color": ["#ababba", "#51b4ff", "#b675ff", "#1ed760"][i], "ids": [String](), "sort": 0,
          "hide": false,
        ]
      } : f
  }
  var collections: [String] { prefs["collections"] as? [String] ?? [] }
  func chat(_ id: String) -> Obj { rooms.first { $0.id == id } ?? [:] }
  func user(_ id: String) -> Obj { users.first { $0.id == id } ?? [:] }
  func other(_ r: Obj) -> Obj { user(r.list("people").first { $0.s("uid") != me }?.s("uid") ?? "") }
  func title(_ r: Obj) -> String { r.s("title").isEmpty ? other(r).s("name") : r.s("title") }
  func history(_ id: String) -> [Obj] {
    messages.filter {
      $0.s("room") == id && $0.i("thread") == 0 && (!$0.b("deleted") || $0.i("comments") > 0)
    }
  }
  func people(_ query: String) -> [Obj] {
    let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
    return users.filter { user in
      user.id != me
        && (q.isEmpty
          || (user.s("name") + " @" + user.s("nick")).localizedCaseInsensitiveContains(q))
    }.sorted { a, b in
      if a.b("online") != b.b("online") { return a.b("online") }
      return a.s("name").localizedStandardCompare(b.s("name")) == .orderedAscending
    }
  }
  func direct(_ uid: String) -> Obj? {
    rooms.first { $0.s("kind") == "direct" && other($0).id == uid }
  }
  func startChat(_ ids: [String], _ name: String = "") {
    guard !isCreating else { return }
    if name.isEmpty, let uid = ids.first, let existing = direct(uid) {
      openChat(existing.id)
      return
    }
    isCreating = true
    let user = me
    Task {
      defer { isCreating = false }
      do {
        let result = try await api("chat", ["ids": ids, "title": name])
        guard me == user else { return }
        awaitingRoom = result.id
        if !chat(result.id).isEmpty { openChat(result.id) }
        sync()
      } catch { hint(describe(error)) }
    }
  }
  func openChat(_ id: String) {
    awaitingRoom = ""
    folder = "all"
    archived = chat(id).b("archive")
    search = ""
    show(id)
  }
  var visible: [Obj] {
    let f = folders.first { $0.id == folder } ?? [:]
    let q = search.trimmingCharacters(in: .whitespacesAndNewlines)
    var matches = Set<String>()
    var newest = [String: Int]()
    for message in messages where !message.b("deleted") {
      let id = message.s("room")
      newest[id] = message.seq
      if !q.isEmpty && (message.preview.localizedCaseInsensitiveContains(q)
        || message.list("tasks").contains(where: { $0.s("title").localizedCaseInsensitiveContains(q) })) {
        matches.insert(id)
      }
    }
    return rooms.filter { r in
      guard r.s("kind") != "saved" else { return false }
      if !q.isEmpty {
        return title(r).localizedCaseInsensitiveContains(q) || matches.contains(r.id)
          || (r.s("kind") == "direct"
            && ("@" + other(r).s("nick")).localizedCaseInsensitiveContains(q))
      }
      return r.b("archive") == archived
        && (folder == "all" || (folder == "private" && r.s("kind") == "direct")
          || (f["ids"] as? [String] ?? []).contains(r.id))
        && (!f.b("hide") || r.i("unread") > 0)
    }.sorted { a, b in
      if f.i("sort") == 1 && (a.i("unread") > 0) != (b.i("unread") > 0) { return a.i("unread") > 0 }
      let left = newest[a.id] ?? 0
      let right = newest[b.id] ?? 0
      if f.i("sort") == 2 || left == right {
        return title(a).localizedStandardCompare(title(b)) == .orderedAscending
      }
      return left > right
    }
  }
  init() {
    #if QA
      home = URL(fileURLWithPath: ProcessInfo.processInfo.environment["XCN_TEST_HOME"]!)
    #else
      home = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        .appendingPathComponent("ХСН")
    #endif
    try? FileManager.default.createDirectory(
      at: home, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    netID = adapters.first?.id ?? ""
    bonjour.changed = { [weak self] in self?.objectWillChange.send() }
    if let d = try? Data(contentsOf: configURL).json {
      netID = d.s("adapter")
      port = String(d.i("port"))
      pilot = d.b("pilot")
      domain = d.s("domain")
      cert = d.s("cert")
      keyPath = d.s("key")
      prevent = d.b("prevent")
    }
  }
  func start() {
    #if QA
      if ProcessInfo.processInfo.environment["XCN_QA"] != nil {
        Task { await qa(self) }
        return
      }
    #endif
    if let d = try? Data(contentsOf: clientURL).json {
      if d.b("host") && exists {
        Task { await launch() }
      } else if !d.s("url").isEmpty {
        base = d.s("url")
        node = d.s("node")
        token = Vault.read(node)
        page = "join"
        if !token.isEmpty { connect() }
      }
    }
  }
  func hint(_ s: String) {
    notice = s
    hintTask?.cancel()
    hintTask = Task {
      try? await Task.sleep(for: .seconds(6))
      if !Task.isCancelled { notice = "" }
    }
  }
  func describe(_ e: Error) -> String {
    if let u = e as? URLError {
      switch u.code {
      case .notConnectedToInternet, .dataNotAllowed:
        return "Нет доступа к LAN. Проверьте «Конфиденциальность и безопасность → Локальная сеть»."
      case .serverCertificateUntrusted, .secureConnectionFailed:
        return "Ошибка TLS. Проверьте имя узла и доверие к сертификату."
      case .appTransportSecurityRequiresSecureConnection:
        return "macOS запретила HTTP. Проверьте адрес локальной сети."
      default: return "Узел недоступен. Проверьте адрес, порт, разрешение LAN и брандмауэр."
      }
    }
    return e.localizedDescription
  }
  func setSleep() {
    if let a = activity {
      ProcessInfo.processInfo.endActivity(a)
      activity = nil
    }
    if prevent && hosting {
      activity = ProcessInfo.processInfo.beginActivity(
        options: [.idleSystemSleepDisabled, .userInitiatedAllowingIdleSystemSleep],
        reason: "ХСН · локальная встреча")
    }
  }
  func launch(_ name: String = "", _ nick: String = "", _ title: String = "") async {
    guard !working && !hosting else { return }
    notice = ""
    working = true
    defer { working = false }
    guard let adapter = Adapter.all.first(where: { $0.id == netID }) else {
      page = "create"
      hint("Выберите доступный Wi-Fi или Ethernet")
      return
    }
    guard let n = Int(port), (1024...65535).contains(n) else {
      hint("Выберите порт 1024–65535")
      return
    }
    let create = !exists
    if create && (name.trimmingCharacters(in: .whitespaces).isEmpty || nick.count < 2) {
      hint("Введите имя и ник от двух символов")
      return
    }
    guard !create || !title.isEmpty else {
      page = "create"
      hint("База не найдена. Укажите название для нового пространства.")
      return
    }
    var cfg: Obj = [
      "ip": adapter.ip, "adapter": adapter.id,
      "local": (SCDynamicStoreCopyLocalHostName(nil) as String? ?? "xcn") + ".local", "port": n,
      "pilot": pilot, "domain": domain, "cert": cert, "key": keyPath, "dir": storage.path,
      "prevent": prevent,
    ]
    do {
      try FileManager.default.createDirectory(at: storage, withIntermediateDirectories: true)
      var launchConfig = cfg
      launchConfig["create"] = create
      launchConfig["name"] = name
      launchConfig["nick"] = nick
      launchConfig["space"] = title
      let proc = try Helper(launchConfig)
      server = proc
      let reply = try await proc.output()
      if reply.i("port") != 0 {
        port = String(reply.i("port"))
        throw Problem("Порт занят. Предложен свободный порт \(port). Нажмите «Запустить».")
      }
      guard reply.s("error").isEmpty else { throw Problem(reply.s("error")) }
      hostIP = adapter.ip
      node = reply.s("node")
      base = reply.s("url")
      token = reply.s("token")
      space = reply.s("space")
      cfg["node"] = node
      try cfg.encoded.write(to: configURL, options: .atomic)
      try (["host": true] as Obj).encoded.write(to: clientURL, options: .atomic)
      setSleep()
      page = "join"
      connect()
      monitor?.invalidate()
      monitor = Timer.scheduledTimer(withTimeInterval: 6, repeats: true) { [weak self] _ in
        Task { @MainActor in self?.watchAdapter() }
      }
    } catch {
      server?.stop()
      server = nil
      page = "create"
      hint(describe(error))
    }
  }
  func disconnect() {
    generation += 1
    connection?.cancel()
    connection = nil
    socket?.cancel(with: .goingAway, reason: nil)
    socket = nil
    pulse?.invalidate()
    together = false
  }
  func reset() {
    disconnect()
    App.delegate.icon?.button?.title = ""
    token = ""
    node = ""
    cursor = 0
    prefTask?.cancel()
    prefTask = nil
    prefQueue = []
    prefOverrides = [:]
    awaitingRoom = ""
    menuSeq = 0
    searchThread = false
    state = [:]
    messages = []
    room = ""
    discussion = Discussion()
    quoteText = ""
    quoteSource = [:]
    drafts = [:]
    queue = []
    tab = 0
    panel = ""
    modal = ""
    base = ""
    space = ""
    page = "start"
    status = ""
    code = ""
    reply = [:]
    edit = [:]
    folder = "all"
    collection = ""
    resetMedia()
    search = ""
    archived = false
  }
  func stop(_ forget: Bool = true) {
    uploadTask?.cancel()
    failed = nil
    monitor?.invalidate()
    monitor = nil
    let proc = server
    server = nil
    proc?.stop()
    bonjour.published?.stop()
    setSleep()
    if forget { try? FileManager.default.removeItem(at: clientURL) }
    reset()
    App.delegate.window?.appearance = NSAppearance(named: .darkAqua)
  }
  func logout() {
    if hosting {
      if confirm(
        "Остановить сервер?",
        "Участников в сети: \(online). Все потеряют связь до следующего запуска.")
      {
        stop()
      }
      return
    }
    Task {
      do {
        _ = try await api("logout")
        try? FileManager.default.removeItem(at: cache)
        try? Vault.save("", node)
        stop()
      } catch { hint(describe(error)) }
    }
  }
  func backup(_ restore: Bool) {
    guard let url = pick(true) else { return }
    let to =
      restore
      ? home.appendingPathComponent("Восстановлено-" + UUID().uuidString)
      : url.appendingPathComponent("ХСН-" + String(Int(Date().timeIntervalSince1970)))
    let cfg: Obj =
      restore ? ["restore": url.path, "to": to.path] : ["dir": storage.path, "to": to.path]
    Task {
      do {
        let proc = try Helper(cfg)
        let r = try await proc.output()
        guard r.b("ok") else { throw Problem(r.s("error")) }
        NSWorkspace.shared.activateFileViewerSelecting([to])
        hint(restore ? "Копия проверена и восстановлена отдельно" : "Копия создана")
      } catch { hint(describe(error)) }
    }
  }
  func request(_ path: String) throws -> URLRequest {
    guard let url = URL(string: base + path), ["http", "https"].contains(url.scheme),
      url.host != nil, url.user == nil, url.password == nil
    else { throw Problem("Проверьте адрес сервера") }
    var r = URLRequest(url: url)
    r.setValue("mac", forHTTPHeaderField: "X-Client")
    if path != "/health" {
      r.setValue(node, forHTTPHeaderField: "X-XCN")
      if !token.isEmpty { r.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
    }
    return r
  }
  func check(_ data: Data, _ response: URLResponse) throws -> Obj {
    let result = data.json
    if let h = response as? HTTPURLResponse, h.statusCode == 401 {
      try? FileManager.default.removeItem(at: cache)
      try? Vault.save("", node)
      stop()
      throw Problem("Сессия истекла или отозвана. Подключитесь заново.")
    }
    if !result.s("error").isEmpty { throw Problem(result.s("error")) }
    if result.isEmpty { throw Problem("Неверный ответ сервера") }
    return result
  }
  func api(_ op: String, _ args: Obj = [:]) async throws -> Obj {
    var r = try request("/api/v1")
    r.httpMethod = "POST"
    r.setValue("application/json", forHTTPHeaderField: "Content-Type")
    var body = args
    body["op"] = op
    r.httpBody = body.encoded
    let (data, res) = try await session.data(for: r)
    return try check(data, res)
  }
  func health() async throws {
    let (data, _) = try await session.data(for: request("/health"))
    let h = data.json
    guard h.i("version") == 1, UUID(uuidString: h.s("node")) != nil else {
      throw Problem("Несовместимая версия сервера")
    }
    guard node.isEmpty || h.s("node") == node else {
      throw Problem("По адресу другой узел. Сеанс не передан.")
    }
    canRestoreWithHost = h.b("assisted")
    node = h.s("node")
    space = h.s("space")
  }
  func discover(_ url: String) {
    let value = url.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let u = URL(string: value.contains("://") ? value : "http://" + value),
      let scheme = u.scheme, let hostname = u.host, ["http", "https"].contains(scheme),
      u.user == nil, u.password == nil
    else {
      hint("Проверьте ссылку")
      return
    }
    disconnect()
    token = ""
    node = ""
    space = ""
    base = scheme + "://" + hostname + ":" + String(u.port ?? 8787)
    Task {
      do {
        try await health()
        page = "profile"
      } catch { hint(describe(error)) }
    }
  }
  func join(_ name: String, _ nick: String, _ link: Bool, _ recovery: String = "", _ assisted: Bool = false) {
    if assisted && !canRestoreWithHost {
      hint("Для восстановления обновите ХСН на Mac организатора до 1.3")
      return
    }
    let g = generation
    Task {
      do {
        let info = try await api(
          "join",
          ["name": name, "nick": nick, "link": link, "mac": true, "recovery": link ? recovery : "", "assisted": assisted])
        code = info.s("code")
        page = "claim"
        while g == generation && page == "claim" {
          try await Task.sleep(for: .seconds(1))
          guard g == generation, page == "claim" else { return }
          let result = try await api("claim", ["key": info.s("key")])
          if result.b("waiting") { continue }
          token = result.s("token")
          try Vault.save(token, node)
          try (["url": base, "node": node] as Obj).encoded.write(to: clientURL, options: .atomic)
          connect()
          return
        }
      } catch {
        if g == generation {
          page = "profile"
          hint(describe(error))
        }
      }
    }
  }
  func connect() {
    disconnect()
    let g = generation
    status = "Подключаемся…"
    connection = Task {
      do {
        try await health()
        guard g == generation else { return }
        if hosting { bonjour.publish(space, Int(port) ?? 8787, node, base) }
        let s = try await api("sync", ["cursor": cursor])
        guard g == generation else { return }
        apply(s)
        page = "chat"
        var req = try request("/ws")
        req.url = URL(
          string: base.replacingOccurrences(of: "http", with: "ws", options: .anchored) + "/ws")
        let ws = session.webSocketTask(with: req)
        socket = ws
        ws.resume()
        try await ws.send(
          .string(String(decoding: (["op": "open", "room": room] as Obj).encoded, as: UTF8.self)))
        status = "В сети"
        retry = 0
        last = Date().formatted(date: .omitted, time: .standard)
        pulse = Timer.scheduledTimer(withTimeInterval: 12, repeats: true) { [weak self] _ in
          Task { @MainActor in self?.tick() }
        }
        flush()
        while g == generation {
          let v = try await ws.receive()
          guard g == generation else { return }
          var a = Obj()
          switch v {
          case .data(let d): a = d.json
          case .string(let t): a = Data(t.utf8).json
          @unknown default: break
          }
          if a.s("op") == "sync" {
            sync()
          } else if a.s("room") == room {
            switch a.s("op") {
            case "together": together = a.b("value")
            case "wave": point = a["x"] as? Double ?? 0.5
            case "typing":
              typing = user(a.s("uid")).s("name") + " печатает…"
              Task {
                try? await Task.sleep(for: .seconds(3))
                typing = ""
              }
            default: break
            }
          }
        }
      } catch {
        guard g == generation else { return }
        status = "Нет связи"
        pulse?.invalidate()
        together = false
        hint(describe(error))
        retry = min(6, retry + 1)
        try? await Task.sleep(
          for: .seconds(min(25, pow(2, Double(retry - 1))) + Double.random(in: 0...0.5)))
        if g == generation { connect() }
      }
    }
  }
  func watchAdapter() {
    guard server != nil && !working else { return }
    guard hosting else {
      stop(false)
      page = "create"
      hint("Сервер остановился. Проверьте адрес и запустите снова.")
      return
    }
    let networks = Adapter.all
    if let updated = networks.first(where: { $0.id == netID }), updated.ip != hostIP {
      let selected = room
      stop(false)
      page = "create"
      adapters = networks
      Task {
        try? await Task.sleep(for: .seconds(1))
        if page == "create" {
          await launch()
          room = selected
        }
      }
    } else if !networks.contains(where: { $0.id == netID }) {
      status = "Нет связи"
      bonjour.published?.stop()
    } else if status == "Нет связи" && socket?.state == .running {
      connect()
    }
  }
  func tick() {
    socket?.sendPing { [weak self] error in
      if error != nil { Task { @MainActor in self?.connect() } }
    }
  }
  func emit(_ op: String, _ x: Double = 0) {
    if op == "typing" {
      guard prefs["typing"] as? Bool != false, Date().timeIntervalSince(typingAt) > 1 else {
        return
      }
      typingAt = Date()
    }
    let msg: Obj = ["op": op, "room": op == "open" && !NSApp.isActive ? "" : room, "x": x]
    socket?.send(.data(msg.encoded)) { _ in }
  }
  func action(_ op: String, _ data: Obj = [:], done: ((Obj) -> Void)? = nil) {
    Task {
      do {
        let result = try await api(op, data)
        done?(result)
        sync()
      } catch { hint(describe(error)) }
    }
  }
  func pref(_ k: String, _ v: Any) {
    prefOverrides[k] = v
    prefQueue.removeAll { $0.0 == k }
    prefQueue.append((k, v))
    guard prefTask == nil else { return }
    prefTask = Task {
      while let (key, value) = prefQueue.first {
        prefQueue.removeFirst()
        do { _ = try await api("prefs", ["key": key, "value": value]) } catch {
          guard !Task.isCancelled else { return }
          if !prefQueue.contains(where: { $0.0 == key }) { prefOverrides.removeValue(forKey: key) }
          hint(describe(error))
        }
        guard !Task.isCancelled else { return }
      }
      prefTask = nil
      sync()
    }
  }
  func show(_ id: String) {
    discussion = Discussion()
    quoteText = ""
    quoteSource = [:]
    editText = ""
    menuSeq = 0
    hoveredSeq = 0
    searchThread = false
    finding = false
    composerFocus += 1
    room = id
    tab = id == me && !id.isEmpty ? 1 : 0
    modal = ""
    reply = [:]
    edit = [:]
    typing = ""
    together = false
    emit("open")
  }
  func navigate(_ n: Int) {
    show(n == 1 ? me : "")
    tab = n
    panel = ""
    search = ""
  }
  func sync() {
    if syncing {
      dirty = true
      return
    }
    syncing = true
    let g = generation
    Task {
      defer {
        syncing = false
        if dirty { sync() }
      }
      repeat {
        dirty = false
        do {
          let d = try await api("sync", ["cursor": cursor])
          guard g == generation else { return }
          apply(d)
        } catch {
          if g == generation {
            hint(describe(error))
            connect()
          }
          return
        }
      } while dirty
    }
  }
  func merge(_ incoming: [Obj]) {
    var dict = Dictionary(uniqueKeysWithValues: messages.map { ($0.seq, $0) })
    for var m in incoming {
      if let old = dict[m.seq], !old.b("contextOnly") { m.removeValue(forKey:"contextOnly") }
      dict[m.seq] = m
    }
    messages = dict.values.sorted { $0.seq < $1.seq }
  }
  func apply(_ s: Obj) {
    let first = me.isEmpty
    let old = messages.last?.seq ?? 0
    let before = rooms.map(\.id)
    let t = prefs.b("together")
    state = s
    if prefTask == nil {
      let applied = s.obj("settings")
      prefOverrides = prefOverrides.filter { key, value in
        !NSDictionary(dictionary: ["v": value]).isEqual(to: ["v": applied[key] ?? NSNull()])
      }
    }
    if !awaitingRoom.isEmpty && !chat(awaitingRoom).isEmpty { openChat(awaitingRoom) }
    cursor = s.i("cursor")
    let theme = prefs["theme"] as? Int ?? 1
    App.delegate.window?.appearance =
      theme == 2 ? nil : NSAppearance(named: theme == 0 ? .aqua : .darkAqua)
    if let status = App.delegate.icon?.button {
      let count = s.list("tickets").count
      status.title = count > 0 ? " \(count)" : ""
      status.imagePosition = .imageLeading
    }
    if first, let data = try? Data(contentsOf: cache).json {
      drafts = data["drafts"] as? [String: String] ?? [:]
      queue = data.list("queue")
    }
    if !s.b("full") && rooms.contains(where: { !before.contains($0.id) }) {
      cursor = 0
      dirty = true
    }
    if s.b("full") { messages = [] } else { messages.removeAll { chat($0.s("room")).isEmpty } }
    merge(s.list("messages"))
    if !room.isEmpty && current.isEmpty { show("") }
    syncDiscussion(s.list("messages"))
    if s.b("full") && inDiscussion && !discussion.loading { fetchDiscussion() }
    if t != prefs.b("together") { emit("open") }
    for r in rooms {
      guard let m = messages.last(where: { $0.s("room") == r.id }) else { continue }
      if m.seq > r.i("got") { action("ack", ["room": r.id, "seq": m.seq]) }
      if !first && m.seq > old && m.s("uid") != me && !m.b("deleted") && !r.b("mute")
        && !m.b("silent") && (room != r.id || !NSApp.isActive || m.i("thread") != discussion.seq) && prefs.b("notify")
      {
        let note = UNMutableNotificationContent()
        note.title = title(r)
        note.body = (m["mentions"] as? [String])?.contains(me) == true ? "Вас упомянули" : "Новое сообщение"
        if prefs["sound"] as? Bool != false { note.sound = .default }
        UNUserNotificationCenter.current().add(
          UNNotificationRequest(identifier: UUID().uuidString, content: note, trigger: nil))
      }
    }
  }
  func read(_ seq: Int) {
    if App.delegate.window?.isKeyWindow == true && NSApp.isActive && seq > current.i("seen") {
      action("ack", ["room": room, "seq": seq, "read": true])
    }
  }
  func persist() {
    if !me.isEmpty {
      try? (["drafts": drafts, "queue": queue] as Obj).encoded.write(to: cache, options: .atomic)
    }
  }
  func cancelAction() {
    edit = [:]
    reply = [:]
    quoteText = ""
    editText = ""
    composerFocus += 1
  }
  func respond(_ msg: Obj, editMode: Bool = false, quote: String = "") {
    guard !readOnly, !msg.b("deleted") else { return }
    menuSeq = 0
    quoteText = editMode ? "" : quote
    edit = editMode ? msg : [:]
    reply = editMode ? [:] : msg
    editText = editMode ? msg.s("text") : ""
    composerFocus += 1
  }
  func send(_ extra: Obj = [:]) {
    guard !readOnly else { return }
    let own = extra["text"] != nil || extra["file"] != nil
    let editing = edit.seq > 0 && !own
    let text = (editing ? editText : drafts[draftKey] ?? "").trimmingCharacters(
      in: .whitespacesAndNewlines)
    guard !text.isEmpty || own else { return }
    if editing {
      guard !editingBusy else { return }
      if edit["tasks"] != nil && text.unicodeScalars.count > 120 {
        hint("Сократите заголовок списка до 120 символов.")
        return
      }
      let seq = edit.seq
      let target = room
      let original = editText
      editingBusy = true
      Task {
        defer { editingBusy = false }
        do {
          _ = try await api("edit", ["room": target, "seq": seq, "text": text])
          if edit.seq == seq && room == target && editText == original { cancelAction() }
          sync()
        } catch { hint(describe(error)) }
      }
      return
    }
    var message: Obj = [
      "room": room, "cid": UUID().uuidString, "text": own ? "" : text,
      "collection": saved ? collection : "",
    ]
    message.merge(extra) { _, new in new }
    message.merge(messageContext()) { _, new in new }
    queue.append(message)
    flush()
    reply = [:]
    quoteText = ""
    if !own { drafts[draftKey] = "" }
    persist()
    composerFocus += 1
  }
  func flush() {
    if flushing || status != "В сети" { return }
    flushing = true
    Task {
      defer { flushing = false }
      while let item = queue.first(where: { $0.s("error").isEmpty }) {
        do {
          _ = try await api("send", item)
          queue.removeAll { $0.s("cid") == item.s("cid") }
          persist()
          sync()
        } catch {
          if error is URLError {
            connect()
            return
          }
          if let i = queue.firstIndex(where: { $0.s("cid") == item.s("cid") }) {
            queue[i]["error"] = describe(error)
            persist()
          }
          hint(describe(error))
        }
      }
    }
  }
  func upload(_ url: URL) {
    guard !uploading, !readOnly else { return }
    let target = room
    let context = messageContext()
    let destination = draftKey
    uploading = true
    progress = 0
    uploadTask = Task {
      defer { uploading = false }
      do {
        guard let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize,
          size <= 50 * 1024 * 1024, size > 0
        else { throw Problem("Размер файла от 1 байта до 50 МБ") }
        let name =
          url.lastPathComponent.addingPercentEncoding(withAllowedCharacters: .alphanumerics)
          ?? "file"
        var req = try request("/api/v1/upload?room=" + target + "&name=" + name)
        req.httpMethod = "POST"
        req.timeoutInterval = 180
        let delegate = Transfer { [weak self] p in Task { @MainActor in self?.progress = p } }
        let (d, res) = try await session.upload(for: req, fromFile: url, delegate: delegate)
        let result = try check(d, res)
        failed = nil
        let upload: Obj = [
          "room": target, "cid": UUID().uuidString, "file": result.s("file"), "text": "",
          "collection": target == me ? collection : "",
        ]
        queue.append(upload.merging(context) { _,v in v })
        if destination == draftKey && reply.seq == context.i("reply") && quoteText == context.s("quoteText") {
          reply = [:]
          quoteText = ""
        }
        persist()
        flush()
      } catch {
        if !Task.isCancelled {
          hint(describe(error) + " · Повторить можно через меню вложений")
          failed = url
        }
      }
    }
  }
  var failed: URL?
  func file(_ m: Obj, _ preview: Bool) async throws -> Data {
    let (data, res) = try await session.data(
      for: request("/api/v1/file/" + m.s("file") + (preview ? "?preview" : "")))
    guard (res as? HTTPURLResponse)?.statusCode == 200 else { throw Problem("Вложение недоступно") }
    return data
  }
  func download(_ m: Obj) {
    let panel = NSSavePanel()
    panel.nameFieldStringValue = m.s("filename")
    if panel.runModal() == .OK, let dest = panel.url {
      Task {
        do {
          let d = try await file(m, false)
          try d.write(to: dest, options: .atomic)
        } catch { hint(describe(error)) }
      }
    }
  }
}
final class Transfer: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
  let changed: (Double) -> Void
  init(_ f: @escaping (Double) -> Void) { changed = f }
  func urlSession(
    _ session: URLSession, task: URLSessionTask, didSendBodyData: Int64, totalBytesSent: Int64,
    totalBytesExpectedToSend: Int64
  ) { changed(Double(totalBytesSent) / Double(max(1, totalBytesExpectedToSend))) }
}
