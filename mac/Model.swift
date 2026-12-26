import SwiftUI
import SystemConfiguration

@MainActor final class Model: ObservableObject {
  @Published var page = "start"
  @Published var notice = ""
  @Published var status = ""
  @Published private(set) var retryAt: Date?
  @Published private(set) var connectionDetail = ""
  @Published var last = ""
  @Published var base = ""
  @Published var space = ""
  @Published private(set) var challenge: JoinChallenge?
  @Published private(set) var submittingJoin = false
  @Published private(set) var discovering = false
  private var discovery: Task<Void, Never>?
  @Published var adapters = Adapter.all
  @Published var netID = ""
  @Published var port = "8787"
  @Published var pilot = false
  @Published var domain = ""
  @Published var cert = ""
  @Published var keyPath = ""
  @Published var prevent = false
  @Published var state: Obj = [:] {
    didSet {
      roomIndex = Dictionary(rooms.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
      userIndex = Dictionary(users.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    }
  }
  private var roomIndex = [String: Obj]()
  private var userIndex = [String: Obj]()
  let profileImages = AvatarImages()
  let deliveryReceipts = DeliveryReceipts()
  private var avatarRevision = 0
  @Published private(set) var book = ChatHistory()
  var messages: [Obj] { book.all }
  func lastPreview(in id: String) -> Obj? { book.rooms[id]?.preview }
  func entries(_ id: String) -> [Obj] { book.rooms[id]?.entries ?? [] }
  @Published var room = "" { didSet { if room != oldValue { openPhoto() } } }
  @Published var localPhoto: ChatPhoto?
  @Published var loadingPhoto = false
  var photoRequest = UUID()
  @Published var tab = 0
  @Published var panel = ""
  var scheduling: ScheduleSession?
  var dateBrowser: DateBrowser?
  var scheduleOffset: TimeInterval = 0
  var forwarding: ForwardSession?
  var portraitDraft: PortraitDraft?
  var collectionEditor: CollectionSession?
  var uploadReview: UploadReview?
  @Published var includeNick = false
  var portraitRequest: UUID?
  @Published var modal = "" {
    didSet {
      if modal != "attachments", let review = uploadReview {
        if documentTickets[review.item.key] == review.id.uuidString {
          documentTickets.removeValue(forKey: review.item.key)
        }
        uploadReview = nil
      }
      if modal != "inviteDevice", includeNick { includeNick = false }
      if modal != "calendar" {
        dateBrowser?.cancel()
        dateBrowser = nil
      }
      if modal != "portrait" { portraitDraft = nil }
      if modal != "collection" { collectionEditor = nil }
      if modal != "scheduled" {
        scheduling?.finish(self)
        scheduling = nil
      }
      if modal != "forward" { forwarding = nil }
    }
  }
  @Published var folder = "all"
  @Published var movingFolder = false
  @Published var collection = ""
  // A document may finish uploading after the user retypes the exact
  // same text. Clear only the revision selected for that upload.
  var documentTickets = [String: String]()
  @Published var drafts = [String: String]() {
    didSet {
      if !documentTickets.isEmpty {
        documentTickets = documentTickets.filter { key, _ in
          (oldValue[key] ?? "").utf8.elementsEqual((drafts[key] ?? "").utf8)
        }
      }
    }
  }
  @Published var queue = [Obj]()
  @Published private(set) var cacheWriteFailed = false
  @Published var search = ""
  @Published var typing = ""
  @Published var together = false
  @Published var point = 0.75
  @Published var working = false
  @Published var activeUploads = [String: ActiveUpload]()
  @Published var failedUploads = [String: UploadSelection]()
  @Published var uploadCancellations = Set<String>()
  @Published var cleanupInFlight = Set<String>()
  var nextCleanup = Date.distantPast
  @Published var recording: VoiceCapture?
  @Published var reply: Obj = [:]
  @Published var discussion = Discussion()
  @Published var jump: MessageJump?
  var messageLinkRequest: Task<Void, Never>?
  var pendingMessageURL: URL?
  var jumpRequest: Task<Void, Never>?
  @Published var quoteText = ""
  @Published var quoteSource: Obj = [:]
  @Published var edits = [String: MessageEdit]()
  @Published var focusSearch = false
  var canRestoreWithHost = false
  @Published var composerFocus = 0
  @Published var searchThread = false
  weak var conversationSearch: ConversationSearch?
  weak var globalSearch: GlobalSearch?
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
  private var preferenceRevision = 0
  var prefQueue = [(String, Any, [StyleChange])]()
  var awaitingRoom = ""
  var isCreating = false
  @Published var archived = false
  @Published var pinScrollRequest = 0
  let bonjour = Bonjour()
  let home: URL
  private var token = "", node = "", hostIP = "", generation = 0, cursor = 0, retry = 0,
    dirty = false, typingAt = Date.distantPast
  private var pingStarted: ContinuousClock.Instant?
  private var sending: Task<Void, Never>?, syncing: Task<Void, Never>?, typingTimer: Task<Void, Never>?
  var alertNode: String { node }
  var alertHighWater = 0
  var waitingAlert: MessageAlert?
  var notified = [String: MessageAlert]()
  var server: Helper?, activity: NSObjectProtocol?, socket: URLSessionWebSocketTask?
  var monitor: Timer?, pulse: Timer?, connection: Task<Void, Never>?, hintTask: Task<Void, Never>?
  #if QA
    var confirmedPings = 0
    var inspectAlert: ((MessageAlert) -> Void)?
    var inspectResponse: ((String) async throws -> Void)?
    var inspectRead: ((Int) throws -> Void)?
    @Published var testWindowActive: Bool?
  #endif
  let visibilityProbes = NSHashTable<VisibleMessage.Probe>.weakObjects()
  var visibilityUpdatePending = false
  var observedMain = Set<Int>()
  var observedTargets = Set<Int>()
  var mainReadCheck: Task<Void, Never>?
  var visibleResult: Int {
    let selected = jump?.highlight ?? conversationSearch?.selected ?? 0
    return visibleRows.contains(selected) ? selected : 0
  }
  private var pendingReadRequests = Set<String>()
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
  var connected: Bool { status == "В сети" }
  func isOnline(_ user: Obj) -> Bool { connected && user.b("online") }
  func presence(_ user: Obj) -> String {
    guard connected else { return "Статус неизвестен" }
    return user.b("online") ? "В сети" : "Не в сети"
  }
  var online: Int { users.filter { $0.b("online") }.count }
  var rooms: [Obj] { state.list("rooms") }
  var users: [Obj] { state.list("users") }
  var prefs: Obj { state.obj("settings").merging(prefOverrides) { _, v in v } }
  var current: Obj { chat(room) }
  var workspaceID: String { node }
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
  func chat(_ id: String) -> Obj { roomIndex[id] ?? [:] }
  func user(_ id: String) -> Obj { userIndex[id] ?? [:] }
  func other(_ r: Obj) -> Obj { user(r.list("people").first { $0.s("uid") != me }?.s("uid") ?? "") }
  func title(_ r: Obj) -> String { r.s("title").isEmpty ? other(r).s("name") : r.s("title") }
  func history(_ id: String) -> [Obj] { book.rooms[id]?.main ?? [] }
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
    let f = chatTabs.first { $0.id == folder } ?? [:]
    let q = search.trimmingCharacters(in: .whitespacesAndNewlines)
    var matches = Set<String>()
    let searchCache = !q.isEmpty && !canSearchAll
    if searchCache {
      for message in messages where !message.b("deleted") {
        if message.preview.localizedCaseInsensitiveContains(q)
          || message.list("tasks").contains(where: { $0.s("title").localizedCaseInsensitiveContains(q) })
        {
          matches.insert(message.s("room"))
        }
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
        && (folder == "all" || (folder == laterTabID && r["later"] != nil) || (folder == "private" && r.s("kind") == "direct")
          || (f["ids"] as? [String] ?? []).contains(r.id))
        && (!f.b("hide") || r.needsAttention)
    }.sorted { a, b in
      if q.isEmpty && a.i("pinRank") != b.i("pinRank") { return a.i("pinRank") > b.i("pinRank") }
      if f.i("sort") == 1 && a.needsAttention != b.needsAttention { return a.needsAttention }
      let left = lastPreview(in: a.id)?.seq ?? 0
      let right = lastPreview(in: b.id)?.seq ?? 0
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
      case .cannotParseResponse, .badServerResponse:
        return "Не удалось прочитать ответ сервера. Проверьте соединение."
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
    discovery?.cancel()
    discovery = nil
    discovering = false
    challenge = nil
    submittingJoin = false
    deliveryReceipts.stop()
    messageLinkRequest?.cancel()
    messageLinkRequest = nil
    mainReadCheck?.cancel()
    mainReadCheck = nil
    retryAt = nil
    connection?.cancel()
    connection = nil
    // Only sync and queued sends are replayable. Every new connection gets
    // independent tasks, and a send always reuses its persisted cid.
    sending?.cancel()
    sending = nil
    syncing?.cancel()
    syncing = nil
    dirty = false
    pingStarted = nil
    socket?.cancel(with: .goingAway, reason: nil)
    socket = nil
    pulse?.invalidate()
    pulse = nil
    typingTimer?.cancel()
    typingTimer = nil
    typing = ""
    together = false
  }
  func reset() {
    clearAlerts()
    alertHighWater = 0
    waitingAlert = nil
    pendingMessageURL = nil
    stopJump()
    cancelVoice()
    clearTransfers()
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
    profileImages.clear()
    state = [:]
    book = ChatHistory()
    room = ""
    discussion = Discussion()
    quoteText = ""
    quoteSource = [:]
    drafts = [:]
    documentTickets = [:]
    queue = []
    uploadCancellations = []
    cleanupInFlight = []
    nextCleanup = .distantPast
    cacheWriteFailed = false
    tab = 0
    panel = ""
    modal = ""
    base = ""
    space = ""
    page = "start"
    status = ""
    connectionDetail = ""
    retry = 0
    reply = [:]
    edits = [:]
    folder = "all"
    collection = ""
    movingFolder = false
    resetMedia()
    search = ""
    archived = false
  }
  func stop(_ forget: Bool = true) {
    monitor?.invalidate()
    monitor = nil
    let proc = server
    server = nil
    proc?.stop()
    bonjour.stopBrowsing()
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
        withMediaWarning("Сейчас в сети \(online) чел. Все потеряют связь до следующего запуска."))
      {
        stop()
      }
      return
    }
    Task {
      do {
        _ = try await api("logout")
        clearUserPhotos()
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
      clearUserPhotos()
      try? FileManager.default.removeItem(at: cache)
      try? Vault.save("", node)
      stop()
      throw Problem("Сессия истекла или отозвана. Подключитесь заново.")
    }
    if (response as? HTTPURLResponse)?.statusCode == 409, let current = result["currentText"] as? String {
      throw EditConflict(current: current)
    }
    if !result.s("error").isEmpty { throw Problem(result.s("error")) }
    // An interrupted response does not prove that the operation failed.
    // Keep retries associated with their original command identifiers.
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    if (400..<500).contains(status) { throw Problem("Сервер отклонил запрос · " + String(status)) }
    guard (200..<300).contains(status) else { throw URLError(.badServerResponse) }
    if result.isEmpty { throw URLError(.cannotParseResponse) }
    return result
  }
  func api(_ op: String, _ args: Obj = [:]) async throws -> Obj {
    let origin = node, credential = token, endpoint = base
    let revision = preferenceRevision
    let photoRevision = avatarRevision
    let portraits = op == "sync" ? AvatarSync(users) : nil
    var r = try request("/api/v1")
    r.httpMethod = "POST"
    r.setValue("application/json", forHTTPHeaderField: "Content-Type")
    var body = args
    body["op"] = op
    portraits?.prepare(&body)
    r.httpBody = body.encoded
    let (data, res) = try await session.data(for: r)
    #if QA
      try await inspectResponse?(op)
    #endif
    try Task.checkCancellation()
    guard origin == node, credential == token, endpoint == base else { throw CancellationError() }
    var result = try check(data, res)
    portraits?.restore(&result)
    if op == "sync", photoRevision != avatarRevision {
      let current = user(me)
      result["users"] = result.list("users").map { item in
        item.id == me
          ? withAvatar(item, value: current.s("avatar"), version: current.s("avatarVersion"))
          : item
      }
    }
    if op == "sync", revision != preferenceRevision {
      result["settings"] = state.obj("settings")
      dirty = true
    }
    return result
  }
  // A disconnected WebSocket doesn't mean the server stopped serving the
  // invitation. Check the same node without sending credentials or changing
  // login state. Ignore a response for a previous address or session.
  func confirmInvitation(_ address: String) async -> Bool {
    let expected = node
    let profile = me
    guard !profile.isEmpty, !expected.isEmpty, address == base,
      var check = try? request("/health")
    else { return false }
    check.timeoutInterval = 2
    check.cachePolicy = .reloadIgnoringLocalCacheData
    guard let (data, response) = try? await session.data(for: check),
      !Task.isCancelled, (response as? HTTPURLResponse)?.statusCode == 200,
      address == base, me == profile, node == expected
    else { return false }
    let result = data.json
    return result.i("version") == 1 && result.s("node") == expected
  }
  func health() async throws {
    let g = generation
    let (data, _) = try await session.data(for: request("/health"))
    guard g == generation else { throw CancellationError() }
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
  func discover(_ url: String, expectedNode: String? = nil) {
    guard let target = JoinAddress(url) else { hint("Проверьте ссылку на пространство"); return }
    disconnect()
    token = ""
    node = expectedNode ?? ""
    space = ""
    notice = ""
    base = target.base
    pendingMessageURL = target.isMessage ? target.link : nil
    discovering = true
    let g = generation
    discovery = Task {
      defer {
        if g == generation {
          discovery = nil
          discovering = false
        }
      }
      do {
        try Task.checkCancellation()
        try await health()
        guard g == generation else { return }
        if target.isMessage {
          guard localMessageAddress(target.link), let hash = target.link.fragment,
            let (spaceID, _) = parsedReference(hash), spaceID == workspaceID
          else {
            pendingMessageURL = nil
            hint("Проверьте ссылку и пространство ХСН")
            return
          }
        }
        bonjour.stopBrowsing()
        page = "profile"
      } catch is CancellationError { return }
      catch {
        guard g == generation else { return }
        pendingMessageURL = nil
        hint(describe(error))
      }
    }
  }
  func join(_ name: String, _ nick: String, _ link: Bool, _ recovery: String = "", _ assisted: Bool = false) {
    guard !submittingJoin, challenge == nil else { return }
    if assisted && !canRestoreWithHost {
      hint("Для восстановления обновите ХСН на Mac организатора до 1.3")
      return
    }
    let g = generation
    submittingJoin = true
    Task {
      defer {
        if g == generation {
          submittingJoin = false
          challenge = nil
        }
      }
      do {
        let info = try await api(
          "join",
          ["name": name, "nick": nick, "link": link, "mac": true, "recovery": link ? recovery : "", "assisted": assisted])
        guard g == generation else { return }
        let ticket = JoinChallenge(info)
        challenge = ticket
        submittingJoin = false
        page = "claim"
        let result = try await ticket.result(self)
        guard g == generation, challenge === ticket, page == "claim" else { return }
        guard let result else {
          page = "profile"
          return
        }
        token = result.s("token")
        try Vault.save(token, node)
        try (["url": base, "node": node] as Obj).encoded.write(to: clientURL, options: .atomic)
        page = "join"
        connect()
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
        nextCleanup = .distantPast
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
        guard g == generation else { return }
        status = "В сети"
        if let link = pendingMessageURL {
          pendingMessageURL = nil
          waitingAlert = nil
          followMessageAddress(link)
        } else if let note = waitingAlert {
          waitingAlert = nil
          if note.date.timeIntervalSinceNow > -60 { openAlert(note) }
        }
        connectionDetail = ""
        retry = 0
        last = Date().formatted(date: .omitted, time: .standard)
        pulse = Timer.scheduledTimer(withTimeInterval: 12, repeats: true) { [weak self] _ in
          Task { @MainActor in
            guard let self, g == self.generation else { return }
            self.tick()
          }
        }
        sync()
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
          if a.s("op") == "pong" {
            #if QA
              if pingStarted != nil { confirmedPings += 1 }
            #endif
            pingStarted = nil
          } else if a.s("op") == "sync" {
            sync()
          } else if a.s("room") == room {
            switch a.s("op") {
            case "together": together = a.b("value")
            case "wave": point = a["x"] as? Double ?? 0.5
            case "typing":
              typing = user(a.s("uid")).s("name") + " печатает…"
              typingTimer?.cancel()
              typingTimer = Task {
                do { try await Task.sleep(for: .seconds(3)) } catch { return }
                guard !Task.isCancelled, g == generation else { return }
                typing = ""
              }
            default: break
            }
          }
        }
      } catch {
        offline(error, expected: g)
      }
    }
  }
  private func offline(_ error: Error, expected: Int) {
    guard generation == expected else { return }
    disconnect()
    let g = generation
    status = "Нет связи"
    connectionDetail = describe(error)
    if page != "chat" { hint(connectionDetail) }
    retry = min(6, retry + 1)
    let delay = min(25, pow(2, Double(retry - 1))) + Double.random(in: 0...0.5)
    retryAt = Date().addingTimeInterval(delay)
    connection = Task {
      try? await Task.sleep(for: .seconds(delay))
      if !Task.isCancelled && g == generation { connect() }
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
    guard let ws = socket else { return }
    let g = generation
    if let started = pingStarted {
      // Coalesced timer callbacks after wake must not expire a new ping.
      guard started.duration(to: .now) >= .seconds(10) else { return }
      offline(URLError(.timedOut), expected: g)
      return
    }
    pingStarted = .now
    // Use the same in-band heartbeat as the web client. A Foundation
    // sendPing callback can get lost while a burst is still arriving.
    // Only the current socket's receive loop can acknowledge this request.
    Task {
      guard g == generation else { return }
      do {
        try await ws.send(.string(#"{"op":"ping"}"#))
      } catch {
        offline(error, expected: g)
      }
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
  func confirmedPreference(_ key: String, value: Any) {
    preferenceRevision += 1
    var confirmed = state.obj("settings")
    confirmed[key] = value
    state["settings"] = confirmed
  }
  func setAvatar(_ data: String, previous: String) async throws {
    let device = state.s("device")
    defer { if state.s("device") == device { sync() } }
    let ack = try await api("prefs", ["key": "avatar", "value": data, "previousAvatar": previous])
    try Task.checkCancellation()
    guard device == state.s("device") else { throw CancellationError() }
    let current = user(me).s("avatarVersion")
    guard current == previous || current == ack.s("avatarVersion") else { return }
    avatarRevision += 1
    preferenceRevision += 1
    state["users"] = users.map { item in
      item.id == me ? withAvatar(item, value: data, version: ack.s("avatarVersion")) : item
    }
  }
  func pref(_ k: String, _ v: Any, style: StyleChange? = nil) {
    if k == "notify", v as? Bool == false { clearAlerts() }
    prefOverrides[k] = v
    let edits = style?.staging(in: prefQueue.first { $0.0 == k }?.2 ?? []) ?? []
    prefQueue.removeAll { $0.0 == k }
    prefQueue.append((k, v, edits))
    guard prefTask == nil else { return }
    prefTask = Task {
      while let (key, value, edits) = prefQueue.first {
        prefQueue.removeFirst()
        do {
          var request: Obj = ["key": key, "value": value]
          if !edits.isEmpty { request["styleChanges"] = edits.map(\.payload) }
          let receipt = try await api("prefs", request)
          try Task.checkCancellation()
          let accepted = edits.isEmpty ? value : receipt["style"] ?? value
          confirmedPreference(key, value: accepted)
          if !prefQueue.contains(where: { $0.0 == key }) { prefOverrides.removeValue(forKey: key) }
        } catch {
          guard !Task.isCancelled else { return }
          if prefQueue.contains(where: { $0.0 == key }) {
            if !edits.isEmpty { hint(describe(error)) }
            continue
          }
          prefOverrides.removeValue(forKey: key)
          hint(describe(error))
        }
        guard !Task.isCancelled else { return }
      }
      prefTask = nil
      sync()
    }
  }
  func show(_ id: String) {
    stopJump()
    cancelVoice()
    discussion = Discussion()
    quoteText = ""
    quoteSource = [:]
    menuSeq = 0
    hoveredSeq = 0
    searchThread = false
    focusSearch = false
    finding = false
    composerFocus += 1
    room = id
    tab = id == me && !id.isEmpty ? 1 : 0
    modal = ""
    reply = [:]
    typingTimer?.cancel()
    typingTimer = nil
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
    guard status == "В сети", !me.isEmpty else { return }
    if syncing != nil {
      dirty = true
      return
    }
    let g = generation
    syncing = Task {
      defer {
        if g == generation {
          syncing = nil
          if dirty { sync() }
        }
      }
      repeat {
        guard g == generation else { return }
        dirty = false
        do {
          let d = try await api("sync", ["cursor": cursor])
          guard g == generation else { return }
          apply(d)
        } catch {
          offline(error, expected: g)
          return
        }
      } while dirty
    }
  }
  // nil means the page failed or belongs to an earlier conversation.
  // Only the size of the regular server page determines exhaustion.
  func loadEarlier(before: Int) async -> Bool? {
    let id = room
    let session = discussion.session
    let lifetime = book.generation
    let start = state.i("cursor")
    do {
      let page = try await api("history", ["room": id, "before": before])
      guard session == discussion.session, room == id, !chat(id).isEmpty,
        book.generation == lifetime else { return nil }
      let revision = page["cursor"] as? Int ?? start
      let rows = page.list("messages")
      merge(book.historyRows(rows, room: id, stale: revision < state.i("cursor")))
      return rows.filter { !$0.b("contextOnly") }.count < 60
    } catch is CancellationError {
      return nil
    } catch {
      if session == discussion.session && book.generation == lifetime { hint(describe(error)) }
      return nil
    }
  }
  func merge(_ incoming: [Obj], full: Bool = false, removed: Set<String> = []) {
    // A history page can arrive after a group was removed from this account.
    let available = incoming.filter { roomIndex[$0.s("room")] != nil }
    if full || !available.isEmpty || !removed.isEmpty {
      book.update(available, full: full, removed: removed)
    }
    if !queue.isEmpty {
      // A sync can acknowledge a send before we receive the HTTP reply.
      var delivered = [String: String]()
      for x in messages where x.s("uid") == me { delivered[x.s("cid")] = x.s("room") }
      let remaining = queue.filter { delivered[$0.s("cid")] != $0.s("room") }
      if remaining.count != queue.count {
        queue = remaining
        persist()
      }
    }
  }
  func apply(_ s: Obj) {
    let first = me.isEmpty
    let before = Set(rooms.map(\.id))
    let t = prefs.b("together")
    let roster = current.i("rosterVersion")
    let hadCollection = !collection.isEmpty && collections.contains(collection)
    let previousKey = hadCollection ? collectionKeys[collection] : nil
    scheduleOffset = s.i("serverNow") > 0 ? TimeInterval(s.i("serverNow")) - Date().timeIntervalSince1970 : 0
    state = s
    if let dateBrowser, !dateBrowser.current(self) { modal = "" }
    if let scheduling, !scheduling.valid(self) { modal = "" }
    if first && !room.isEmpty { openPhoto() }
    for lost in before.subtracting(rooms.map(\.id)) { clearPhoto(lost) }
    if let key = previousKey, chat(me)["collectionKeys"] != nil {
      let keys = collectionKeys
      if keys[collection] != key { collection = keys.first { $0.value == key }?.key ?? "" }
    } else if hadCollection && !collections.contains(collection) {
      collection = ""
    }
    if !chatTabs.contains(where: { $0.id == folder }) { folder = "all" }
    if !edits.isEmpty {
      let allowed = Set(rooms.map(\.id))
      edits = edits.filter { allowed.contains($0.value.message.s("room")) }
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
      if data.s("uploadDevice") == uploadDevice {
        uploadCancellations = Set(data["uploadCancellations"] as? [String] ?? [])
      }
    }
    if nextCleanup <= Date() { resumeCleanup() }
    if !s.b("full") && rooms.contains(where: { !before.contains($0.id) }) {
      cursor = 0
      dirty = true
    }
    merge(s.list("messages"), full: s.b("full"), removed: before.subtracting(roomIndex.keys))
    checkTransfers()
    if !room.isEmpty && current.isEmpty { show("") }
    syncDiscussion(s.list("messages"))
    syncWindow(s)
    if readOnly { cancelVoice() }
    if s.b("full") && inDiscussion && !discussion.loading { fetchDiscussion() }
    if t != prefs.b("together") || roster != current.i("rosterVersion") { emit("open") }
    deliveryReceipts.update(self)
    processAlerts(s.list("messages"), previous: before, initial: first)
  }
  var readingWindowActive: Bool {
    #if QA
      if let testWindowActive { return testWindowActive }
    #endif
    return App.delegate.window?.isKeyWindow == true && NSApp.isActive
  }
  func read(_ seq: Int) {
    guard connected, conversationSearch?.request == nil, seq > readThrough,
      readingWindowActive else { return }
    if jump == nil && !inDiscussion {
      if pendingMain {
        checkReadRange()
      } else if !saved && modal.isEmpty && !searchThread {
        action("ack", ["room": room, "seq": seq, "read": true])
      }
      return
    }
    let pending = jump != nil
    guard canConfirmRead(seq, pending: pending) else { return }
    let session = discussion.session, g = generation, location = room
    let key = "\(g)-\(session)-\(seq)-\(pending)"
    guard pendingReadRequests.insert(key).inserted else { return }
    Task {
      defer { pendingReadRequests.remove(key) }
      for delay in [0, 400, 800, 1600] {
        if delay > 0 { try? await Task.sleep(for: .milliseconds(delay)) }
        guard generation == g, location == room, discussion.session == session,
          canConfirmRead(seq, pending: pending) else { return }
        do {
          #if QA
            try inspectRead?(seq)
          #endif
          _ = try await api("ack", ["room": room, "seq": seq, "read": true])
          sync()
          return
        } catch is URLError {
          continue
        } catch {
          return
        }
      }
    }
  }
  private func canConfirmRead(_ seq: Int, pending: Bool) -> Bool {
    guard modal.isEmpty, seq > readThrough, connected, readingWindowActive,
      conversationSearch?.request == nil else { return false }
    if pending {
      guard let page = jump, page.source == .pending, page.first == seq, page.highlight == seq
      else { return false }
      return visibleResult == seq
    }
    // A late response must never mark a scrolled-away comment or a newer
    // result in the same room. Query the live AppKit clipping rectangle.
    guard inDiscussion, jump == nil, !searchThread, !discussion.loading, discussion.anchor == 0,
      discussion.target == 0 else { return false }
    return visibleRows.contains(seq)
  }
  @discardableResult func persist() -> Bool {
    guard !me.isEmpty else { return false }
    do {
      let data = try JSONSerialization.data(withJSONObject: [
        "drafts": drafts, "queue": queue, "uploadDevice": uploadDevice,
        "uploadCancellations": Array(uploadCancellations),
      ] as Obj)
      try data.write(to: cache, options: .atomic)
      if cacheWriteFailed { cacheWriteFailed = false }
      return true
    } catch {
      if !cacheWriteFailed {
        cacheWriteFailed = true
        hint("Не удалось сохранить черновики и очередь на Mac. Не закрывайте приложение.")
      }
      return false
    }
  }
  func cancelAction() {
    editor = MessageEdit()
    reply = [:]
    quoteText = ""
    composerFocus += 1
  }
  func respond(_ msg: Obj, editMode: Bool = false, quote: String = "") {
    guard !readOnly, recording == nil, !msg.b("deleted") else { return }
    searchThread = false
    menuSeq = 0
    quoteText = editMode ? "" : quote
    editor = editMode ? MessageEdit(message: msg, text: msg.s("text")) : MessageEdit()
    reply = editMode ? [:] : msg
    composerFocus += 1
  }
  func send(_ extra: Obj = [:]) {
    guard !readOnly else { return }
    let own = extra["text"] != nil || extra["file"] != nil
    if edit.seq > 0 && !own {
      saveEdit()
      return
    }
    let text = (drafts[draftKey] ?? "").messageBody
    guard !text.isEmpty || own else { return }
    if !own && text.unicodeScalars.count > messageLimit {
      hint("Сократите сообщение или отправьте текст файлом")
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
    stopJump()
    searchThread = false
    reply = [:]
    quoteText = ""
    if !own { drafts[draftKey] = "" }
    persist()
    composerFocus += 1
  }
  func retrySend(_ cid: String) {
    guard let index = queue.firstIndex(where: { $0.s("cid") == cid }) else { return }
    queue[index].removeValue(forKey: "error")
    persist()
    if status == "Нет связи" { connect() } else { flush() }
  }
  func flush() {
    guard sending == nil, !me.isEmpty, status == "В сети" else { return }
    let g = generation
    sending = Task {
      defer { if g == generation { sending = nil } }
      while g == generation, let item = queue.first(where: { $0.s("error").isEmpty }) {
        do {
          var payload = item
          payload.removeValue(forKey: "localText")
          let receipt = try await api("send", payload)
          guard g == generation else { return }
          guard receipt.seq > 0 else { throw Problem("Сервер не подтвердил отправку") }
          discardSend(item.s("cid"))
          if receipt.b("unfiled") { hint("Подборка удалена. Запись осталась в «Избранном».") }
          sync()
        } catch {
          guard g == generation else { return }
          guard let i = queue.firstIndex(where: { $0.s("cid") == item.s("cid") }) else { continue }
          if error is URLError {
            offline(error, expected: g)
            return
          }
          queue[i]["error"] = describe(error)
          persist()
          if item.s("room") != room || item.i("thread") != discussion.seq {
            hint("Сообщение не отправлено · " + title(chat(item.s("room"))))
          }
        }
      }
    }
  }
  func file(_ m: Obj, _ preview: Bool, thumbnail: Bool = false) async throws -> Data {
    let query = preview ? (thumbnail ? "?preview&thumb" : "?preview") : ""
    let (data, res) = try await session.data(
      for: request("/api/v1/file/" + m.s("file") + query))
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
