import AVFoundation
import SwiftUI

// Delay a response from the real LAN server. Releasing it deliberately
// reports a late transport error, even if the original task was cancelled.
@MainActor private final class DelayedResponse {
  private var waiting: CheckedContinuation<Void, Never>?
  private var intercepted = false
  let op: String
  init(_ op: String) { self.op = op }
  var held: Bool { waiting != nil }
  func inspect(_ operation: String) async throws {
    guard operation == op, !intercepted else { return }
    intercepted = true
    await withCheckedContinuation { waiting = $0 }
    throw URLError(.networkConnectionLost)
  }
  func release() {
    waiting?.resume()
    waiting = nil
  }
}

@MainActor private func checkReconnect(_ m: Model, op: String) async throws {
  let gate = DelayedResponse(op)
  m.inspectResponse = { try await gate.inspect($0) }
  defer {
    m.inspectResponse = nil
    gate.release()
  }
  let one = "До смены сети · " + op, two = "После смены сети · " + op
  if op == "send" { m.send(["text": one]) } else { m.sync() }
  for _ in 0..<85 where !gate.held { try await Task.sleep(for: .milliseconds(40)) }
  guard gate.held else { throw Problem("missing delayed " + op) }
  m.connect()
  if op == "send" {
    m.send(["text": two])
  } else {
    for _ in 0..<85 where m.status != "В сети" { try await Task.sleep(for: .milliseconds(40)) }
    _ = try await m.api("send", ["room": m.room, "text": two, "cid": UUID().uuidString])
  }
  for _ in 0..<85 {
    if m.queue.isEmpty && m.history(m.room).contains(where: { $0.s("text") == two }) { break }
    try await Task.sleep(for: .milliseconds(40))
  }
  let seen = m.history(m.room).map { $0.s("text") }.filter { $0 == one || $0 == two }
  guard m.queue.isEmpty, seen == (op == "send" ? [one, two] : [two]) else {
    throw Problem("blocked or duplicated delivery after reconnect · " + op)
  }
  let live = m.socket
  gate.release()
  try await Task.sleep(for: .milliseconds(180))
  guard m.socket === live && m.status == "В сети" else { throw Problem("late failure closed socket") }
}

@MainActor private func checkCacheFailure() throws {
  // Only in the disposable QA profile. A directory at the file path makes
  // the atomic write fail without touching actual user settings.
  let model = Model()
  model.state = ["me": UUID().uuidString]
  model.room = "general"
  let cid = UUID().uuidString
  model.queue = [["room": "general", "cid": cid, "text":"Оставить текст", "error":"Отказ"]]
  let manager = FileManager.default
  try manager.createDirectory(at: model.cache, withIntermediateDirectories: false)
  defer { try? manager.removeItem(at: model.cache) }
  guard !model.returnText(cid), model.cacheWriteFailed, model.queue.count == 1,
        (model.drafts[model.draftKey] ?? "").isEmpty
    else { throw Problem("lost text on failed local write") }
  model.queue[0].removeValue(forKey: "error")
  model.discardSend(cid, manual: true)
  guard model.queue.count == 1, !model.queue[0].s("error").isEmpty
    else { throw Problem("failed removal allowed automatic delivery") }
  try manager.removeItem(at: model.cache)
  guard model.returnText(cid), !model.cacheWriteFailed,
        model.drafts[model.draftKey] == "Оставить текст", model.queue.isEmpty
    else { throw Problem("cache did not recover") }
}

// A real AAC file, generated without opening a microphone.
private func makeAudioFixture(_ url: URL, silentLoops: Int = 0) throws {
  let file = try AVAudioFile(forWriting: url, settings: [
    AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100,
    AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 96000,
  ])
  guard let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 88200),
    let samples = buffer.floatChannelData?[0] else { throw Problem("no test audio buffer") }
  buffer.frameLength = 88200
  if silentLoops > 0 {
    samples.update(repeating: 0, count: 88200)
    for _ in 0..<silentLoops { try file.write(from: buffer) }
    return
  }
  for i in 0..<88200 {
    samples[i] = 0.01 * sin(Float(i) * 2 * .pi * 220 / 44100)
  }
  try file.write(from: buffer)
}

@MainActor private func checkStyleSync(_ m: Model, snap: (String) async -> Void) async throws {
  func wait(_ step: String, _ predicate: () -> Bool) async throws {
    for _ in 0..<170 {
      if predicate() { return }
      try await Task.sleep(for: .milliseconds(40))
    }
    throw Problem("theme sync " + step)
  }
  try await wait("start") { m.prefTask == nil }
  guard let who = m.users.first(where: { $0.id != m.me })?.id else {
    throw Problem("missing participant")
  }
  let old = m.prefs.obj("chatStyle")
  let previousRoom = m.room
  let id = try await m.api("chat", ["ids": [who], "title": "Вечер у реки"]).id
  let first = DelayedResponse("prefs")
  m.inspectResponse = { try? await first.inspect($0) }
  defer {
    first.release()
    m.inspectResponse = nil
    m.notice = ""
    m.show(previousRoom)
  }
  m.show("general")
  m.style("background", "ocean", forChat: true)
  try await wait("first") { first.held }
  let actions: [Obj] = [
    ["scope": id, "values": ["background": "forest"]],
    ["scope": "general", "values": ["corners": 19]],
    ["scope": "", "values": ["font": "round"]],
  ]
  _ = try await m.api("prefs", ["key": "chatStyle", "value": old, "styleChanges": actions])
  m.style("bubbles", "tint", forChat: true)
  m.style("density", "tight", forChat: true)
  m.style("rainEffect", true)
  guard m.activeDesign.density == "tight", m.activeDesign.bubbles == "tint",
    m.baseStyle.b("rainEffect")
  else { throw Problem("theme preview") }
  first.release()
  try await wait("merged") {
    m.prefTask == nil && m.activeDesign.corners == 19
      && m.baseStyle.obj("rooms").obj(id).s("background") == "forest"
  }
  // An earlier preset may pin a different font in this room. A global
  // edit must leave that selection alone until the room is reset below.
  let localFont = old.obj("rooms").obj("general")["font"] as? String
  guard m.activeDesign.background == "ocean", m.activeDesign.bubbles == "tint",
    m.activeDesign.density == "tight", m.baseStyle.b("rainEffect"),
    m.baseStyle.s("font") == "round", m.activeDesign.font == (localFont ?? "round")
  else { throw Problem("lost concurrent theme edit") }
  await snap("mac-theme-sync")
  m.resetRoomStyle()
  m.style("ink", "", forChat: true)
  try await wait("only this room") {
    m.prefTask == nil && m.baseStyle.obj("rooms").obj("general")["background"] == nil
      && m.baseStyle.obj("rooms").obj(id).s("background") == "forest"
      && m.activeDesign.font == "round"
  }
  m.pref("chatStyle", old)
  try await wait("restore") { m.prefTask == nil }
}

@MainActor private func checkDeliveryReceipts(_ m: Model) async throws {
  guard let peer = m.users.first(where: { $0.id != m.me }) else {
    throw Problem("no delivery peer")
  }
  let old = m.room
  let active = m.testWindowActive
  func wait(_ why: String, _ predicate: () -> Bool) async throws {
    for _ in 0..<235 {
      if predicate() { return }
      try await Task.sleep(for: .milliseconds(40))
    }
    throw Problem("delivery " + why)
  }
  m.testWindowActive = false
  m.disconnect()
  m.status = "Нет связи"
  defer {
    m.inspectResponse = nil
    m.testWindowActive = active
  }
  var latest = [String: Int]()
  for i in 1...5 {
    let id = try await m.api("chat", ["title": "Встреча " + String(i), "ids": [peer.id]]).id
    latest[id] = try await m.api("send", ["room": id, "cid": UUID().uuidString, "text": "Начало"])
      .seq
  }
  var requests = 0
  var singles = 0
  m.inspectResponse = { op in
    if op == "ack" { singles += 1 }
    if op == "delivered" {
      requests += 1
      if requests == 1 { throw URLError(.networkConnectionLost) }
    }
  }
  let snapshot = try await m.api("sync")
  m.apply(snapshot)
  let batched = snapshot.i("deliveryAPI") >= 1
  if batched {
    try await wait("retry") { requests == 2 }
    guard singles == 0 else { throw Problem("delivery repeated individually") }
  } else {
    try await wait("legacy hub") { singles >= latest.count }
  }
  var confirmed = try await m.api("sync")
  func matching(_ room: Obj) -> Bool {
    if let seq = latest[room.id] { return room.i("got") == seq && room.i("seen") == 0 }
    return false
  }
  for _ in 0..<40 where confirmed.list("rooms").filter(matching).count != latest.count {
    try await Task.sleep(for: .milliseconds(50))
    confirmed = try await m.api("sync")
  }
  guard confirmed.list("rooms").filter(matching).count == latest.count else {
    throw Problem("delivery batch result")
  }
  m.apply(confirmed)
  requests = 0
  singles = 0
  let id = latest.keys.sorted().first!
  let next = try await m.api("send", ["room": id, "cid": UUID().uuidString, "text": "Продолжение"])
    .seq
  confirmed = try await m.api("sync")
  confirmed.removeValue(forKey: "deliveryAPI")
  m.apply(confirmed)
  try await wait("legacy fallback") { singles == 1 }
  m.inspectResponse = nil
  m.connect()
  try await wait("reconnect") { m.connected && m.chat(id).i("got") == next }
  guard requests == 0, m.room == old, m.chat(id).i("seen") == 0 else {
    throw Problem("delivery changed read state")
  }
}

@MainActor private func checkPreferenceChanges(_ m: Model) async throws {
  let pending = DelayedResponse("prefs")
  m.inspectResponse = { try? await pending.inspect($0) }
  defer {
    pending.release()
    m.inspectResponse = nil
  }
  m.pref("typing", false)
  for _ in 0..<80 where !pending.held { try await Task.sleep(for: .milliseconds(35)) }
  guard pending.held else { throw Problem("missing pending preference") }
  // A second successful write lands before the first acknowledgement.
  _ = try await m.api("prefs", ["key": "typing", "value": true])
  pending.release()
  for _ in 0..<120 {
    if m.prefTask == nil && m.prefs.b("typing") && m.prefOverrides["typing"] == nil { break }
    try await Task.sleep(for: .milliseconds(40))
  }
  guard m.prefTask == nil, m.prefs.b("typing"), m.prefOverrides["typing"] == nil
  else { throw Problem("stale native privacy preference") }
  m.pref("typing", "invalid")
  for _ in 0..<80 where m.prefTask != nil { try await Task.sleep(for: .milliseconds(35)) }
  guard m.prefs.b("typing"), m.prefOverrides["typing"] == nil
  else { throw Problem("rejected privacy setting did not roll back") }
  m.notice = ""
}

@MainActor private func checkRoomPins(_ m: Model, snap: (String) async -> Void) async throws {
  m.navigate(0)
  m.archived = false
  m.search = ""
  m.folder = "all"
  guard let friend = m.users.first(where: { $0.id != m.me }) else {
    throw Problem("room pin fixture")
  }
  let special = try await m.api("chat", ["title": "Свои", "ids": [friend.id]]).id
  m.sync()
  for _ in 0..<100 where m.chat(special).isEmpty { try await Task.sleep(for: .milliseconds(35)) }
  let oldRoom = m.room
  let counter = m.pinScrollRequest
  func expect(_ ids: [String]) async throws {
    for _ in 0..<100 {
      let all = m.visible
      if Array(all.prefix(ids.count)).map(\.id) == ids
        && all.filter({ $0.i("pinRank") > 0 }).map(\.id) == ids { return }
      try await Task.sleep(for: .milliseconds(35))
    }
    throw Problem("room pin order " + ids.joined(separator: ","))
  }
  try await m.changeRoomPin(special, .pin)
  try await expect([special])
  try await m.changeRoomPin("general", .pin)
  try await expect(["general", special])
  try await m.changeRoomPin(special, .pin)
  try await expect(["general", special])
  guard m.pinActions(m.chat(special)) == [.unpin, .first],
        m.pinActions(m.chat("general")) == [.unpin] else {
    throw Problem("room pin actions")
  }
  try await m.changeRoomPin(special, .first)
  try await expect([special, "general"])
  guard m.pinScrollRequest == counter + 3, m.room == oldRoom else {
    throw Problem("pin switched current conversation")
  }
  m.notice = ""
  await snap("mac-pins")
  m.show("general")
  m.modal = "info"
  await snap("mac-pin-info")
  m.modal = ""
  try await m.changeRoomPin(special, .unpin)
  try await m.changeRoomPin("general", .unpin)
  try await expect([])
  try await checkGroupProfile(m, id: special, snap: snap)
  try await checkAvatarSync(m, snap: snap)
  try await checkPortraitCrop(m, snap: snap)
  try await checkGroupLeave(m, snap: snap)
  try await checkForward(m, snap: snap)
  try await checkLater(m, snap: snap)
  try await checkMessageLinks(m, snap: snap)
  try await checkMessagePins(m, snap: snap)
  try await checkLateHistory(m)
  try await checkSavedCounts(m, snap: snap)
  try await checkCollections(m, snap: snap)
  try await checkDestination(m, snap: snap)
}

@MainActor private func checkDestination(_ m: Model, snap: (String) async -> Void) async throws {
  func wait(_ name: String, _ ready: () -> Bool) async throws {
    for _ in 0..<180 {
      if ready() { return }
      try await Task.sleep(for: .milliseconds(45))
    }
    throw Problem("destination " + name)
  }
  let old = m.room
  let oldSelection = m.collection
  let room = m.me
  let oldDraft = m.drafts[m.me]
  defer {
    m.drafts[room] = oldDraft
    m.collection = oldSelection
    m.navigate(0)
    m.show(old)
    m.notice = ""
  }
  func change(_ mode: String, _ data: Obj) async throws {
    let params: Obj = ["cid": UUID().uuidString, "room": room, "mode": mode]
    _ = try await m.api("manageCollection", params.merging(data) { _, new in new })
  }
  let title = "Каникулы"
  let newName = "У моря"
  let note = "Проверить время поезда"
  try await change("create", ["title": title])
  try await wait("creation") { m.collectionKeys[title] != nil }
  let key = m.collectionKeys[title]!
  m.navigate(1)
  m.collection = title
  m.drafts[room] = note
  let selected = UploadSelection(source: .text("Купить билеты"), name: "Расписание.txt", model: m)
  let status = m.status
  m.status = "Нет связи"
  m.send()
  m.status = status
  guard let i = m.queue.lastIndex(where: { $0.s("text") == note }),
    m.queue[i].s("collectionKey") == key, selected.context.s("collectionKey") == key
  else { throw Problem("missing key") }
  let cid = m.queue[i].s("cid")
  m.queue[i]["error"] = "Повторить"
  m.drafts[room] = "Добавить в календарь"
  try await change("rename", ["name": title, "title": newName, "version": m.collectionVersion!])
  try await wait("follow rename") {
    m.collection == newName && m.pendingHere.contains { $0.s("cid") == cid }
  }
  await snap("mac-collection-queued")
  try await wait("saved search") { m.conversationSearch?.request?.collection == newName }
  guard let search = m.conversationSearch else { throw Problem("saved search unavailable") }
  search.day = SearchDay().id
  try await wait("exclude queued date") { search.request?.includesPendingNotes == false }
  guard m.pendingHere.contains(where: { $0.s("cid") == cid }) else {
    throw Problem("saved search discarded waiting note")
  }
  search.day = 0
  try await wait("restore queued note") { search.request?.includesPendingNotes == true }
  m.retrySend(cid)
  try await wait("resolved") {
    m.history(room).contains { $0.s("cid") == cid && $0.s("collection") == newName }
      && m.savedCount(newName) == 1
  }
  try await change("remove", ["name": newName, "version": m.collectionVersion!])
  try await wait("delete") { m.collection.isEmpty && !m.collections.contains(newName) }
  try await change("create", ["title": title])
  try await wait("new collection") { m.collectionKeys[title] != nil }
  guard m.collectionKeys[title] != key else { throw Problem("resurrected key") }
  m.beginUpload(selected)
  try await wait("late file") {
    m.history(room).contains { $0.s("filename") == "Расписание.txt" && $0.s("collection").isEmpty }
  }
  guard m.savedCount(title) == 0, m.drafts[room] == "Добавить в календарь" else {
    throw Problem("wrong collection or changed draft")
  }
  await snap("mac-collection-delivery")
}

@MainActor private func checkCollections(_ m: Model, snap: (String) async -> Void) async throws {
  func wait(_ name: String, _ check: () -> Bool) async throws {
    for _ in 0..<180 {
      if check() { return }
      try await Task.sleep(for: .milliseconds(40))
    }
    throw Problem("collection editor " + name)
  }
  let room = m.room
  let filter = m.collection
  let notes = m.me
  let draft = m.drafts[m.me]
  let window = App.delegate.window!
  let size = window.contentView!.frame.size
  let title = "Выходные"
  let newTitle = "Идеи для поездки"
  defer {
    m.inspectResponse = nil
    m.drafts[notes] = draft
    m.modal = ""
    m.collection = filter
    m.navigate(0)
    m.show(room)
    m.notice = ""
    window.setContentSize(size)
  }
  m.navigate(1)
  m.collection = ""
  m.drafts[notes] = "Заехать за палаткой"
  window.setContentSize(NSSize(width: 750, height: 530))
  let seq = try await m.api(
    "send", ["room": notes, "text": "Прогулка у озера", "cid": UUID().uuidString]
  ).seq
  try await wait("start") {
    m.history(notes).last?.seq == seq && m.saved && m.collectionVersion != nil
  }
  guard let item = m.book.message(seq) else { throw Problem("missing new note") }
  m.editCollection(item: item)
  await snap("mac-collection-create")
  guard let create = m.collectionEditor else { throw Problem("editor lost") }
  var attempts = 0
  m.inspectResponse = { op in
    guard op == "manageCollection" else { return }
    attempts += 1
    if attempts == 1 { throw URLError(.networkConnectionLost) }
  }
  try await m.changeCollection(create, title: title, remove: false, cid: UUID().uuidString)
  m.inspectResponse = nil
  guard attempts == 2 else { throw Problem("collection retry") }
  try await wait("created") {
    m.modal.isEmpty && m.savedCount(title) == 1 && m.collection == title
      && m.book.message(seq)?.s("collection") == title
  }
  m.editCollection(title)
  guard let rename = m.collectionEditor else { throw Problem("missing rename") }
  await snap("mac-collection-edit")
  try await m.changeCollection(rename, title: newTitle, remove: false, cid: UUID().uuidString)
  try await wait("renamed") {
    m.modal.isEmpty && m.collection == newTitle && m.savedCount(newTitle) == 1
      && !m.collections.contains(title) && m.book.message(seq)?.s("collection") == newTitle
  }
  m.editCollection(newTitle)
  guard let stale = m.collectionEditor else { throw Problem("stale editor missing") }
  _ = try await m.api(
    "manageCollection",
    ["room": notes, "mode": "create", "title": "Книги", "cid": UUID().uuidString])
  try await wait("conflict") { m.collectionVersion != stale.version }
  await snap("mac-collection-conflict")
  var refused = false
  do { try await m.changeCollection(stale, title: "", remove: true, cid: UUID().uuidString) } catch
  { refused = error.localizedDescription.contains("изменились") }
  guard refused, m.collections.contains(newTitle) else { throw Problem("stale removal") }
  m.modal = ""
  m.editCollection(newTitle)
  guard let removal = m.collectionEditor else { throw Problem("missing confirmation") }
  try await m.changeCollection(removal, title: "", remove: true, cid: UUID().uuidString)
  try await wait("removed") {
    m.modal.isEmpty && m.collection.isEmpty && !m.collections.contains(newTitle)
      && m.book.message(seq)?.s("collection") == ""
  }
  guard m.book.message(seq)?.s("text") == "Прогулка у озера",
    m.drafts[notes] == "Заехать за палаткой"
  else { throw Problem("note or draft lost") }
}

@MainActor private func checkSavedCounts(_ m: Model, snap: (String) async -> Void) async throws {
  func wait(_ step: String, _ ready: () -> Bool) async throws {
    for _ in 0..<160 {
      if ready() { return }
      try await Task.sleep(for: .milliseconds(40))
    }
    throw Problem("saved counts " + step)
  }
  let window = App.delegate.window!
  let size = window.contentView!.frame.size
  let oldRoom = m.room
  let oldCollection = m.collection
  let draft = m.drafts[m.me]
  let original = m.collections
  let first = "Встречи"
  let second = "Мысли"
  let notes = m.me
  let start = m.savedCount("") ?? 0
  let pinTotal = m.chat(notes).obj("messagePin").i("count")
  defer {
    m.drafts[notes] = draft
    m.collection = oldCollection
    m.navigate(0)
    m.show(oldRoom)
    m.notice = ""
    window.setContentSize(size)
  }
  _ = try await m.api("prefs", ["key": "collections", "value": original + [first, second]])
  func add(_ text: String, _ key: String) async throws -> Int {
    try await m.api(
      "send", ["room": notes, "text": text, "collection": key, "cid": UUID().uuidString]
    ).seq
  }
  let entry = try await add("Выставка на Петровке в восемь", first)
  _ = try await m.api("pin", ["room": notes, "seq": entry, "value": true])
  for i in 1...61 { _ = try await add("Запись \(i)", i % 2 == 0 ? second : "") }
  let last = try await add("Маршрут для велопрогулки", second)
  try await wait("posts") { m.history(notes).last?.seq == last }
  m.apply(try await m.api("sync"))
  let previous = m.conversationSearch
  m.navigate(1)
  m.drafts[notes] = "Посмотреть расписание"
  m.collection = ""
  window.setContentSize(NSSize(width: 750, height: 530))
  try await wait("sidebar") {
    m.conversationSearch != nil && m.conversationSearch !== previous && m.saved
  }
  guard m.savedCount("") == start + 63, m.savedCount(first) == 1, m.savedCount(second) == 31,
    m.current.obj("messagePin").i("count") == pinTotal + 1, m.book.message(entry) == nil,
    let find = m.conversationSearch
  else { throw Problem("saved cold counts") }
  await snap("mac-saved-totals")
  find.savedFilter = 4
  try await wait("pin") { find.items.contains { $0.seq == entry } }
  m.collection = first
  try await wait("intersection") {
    find.request?.collection == first && find.items.map(\.seq) == [entry]
  }
  await snap("mac-saved-old-pin")
  m.searchThread = true
  find.query = "Петровке"
  try await wait("query") { find.request?.term == "Петровке" && find.items.map(\.seq) == [entry] }
  m.searchThread = false
  try await wait("filter retained") {
    find.query.isEmpty && find.savedFilter == 4 && find.items.map(\.seq) == [entry]
  }
  _ = try await m.api("collection", ["room": notes, "seq": entry, "collection": second])
  try await wait("moved") {
    m.savedCount(first) == 0 && m.savedCount(second) == 32 && find.items.isEmpty
  }
  m.collection = second
  try await wait("found again") { find.items.map(\.seq) == [entry] }
  _ = try await m.api("delete", ["room": notes, "seq": entry])
  try await wait("delete") {
    m.savedCount("") == start + 62 && m.savedCount(second) == 31 && find.items.isEmpty
  }
  guard m.drafts[notes] == "Посмотреть расписание" else { throw Problem("lost saved draft") }
}

@MainActor private func checkMessagePins(_ m: Model, snap: (String) async -> Void) async throws {
  func wait(_ label: String, _ ok: () -> Bool) async throws {
    for _ in 0..<140 {
      if ok() { return }
      try await Task.sleep(for: .milliseconds(40))
    }
    throw Problem("message pins " + label)
  }
  let window = App.delegate.window!
  let size = window.contentView!.frame.size
  let previous = m.room
  let member = m.users.first(where: { $0.id != m.me })!
  let id = try await m.api("chat", ["title": "Праздник на крыше", "ids": [member.id]]).id
  defer {
    m.drafts[id] = nil
    m.show(previous)
    m.notice = ""
    window.setContentSize(size)
  }
  func post(_ text: String, thread: Int = 0) async throws -> Int {
    var fields: Obj = ["text": text, "room": id, "cid": UUID().uuidString]
    if thread > 0 { fields["thread"] = thread }
    return try await m.api("send", fields).seq
  }
  func pin(_ seq: Int, _ value: Bool) async throws -> Obj {
    try await m.api("pin", ["room": id, "seq": seq, "value": value])
  }
  let root = try await post("Встречаемся в 18:00 у входа со двора")
  let comment = try await post("Код домофона отправлю лично", thread: root)
  _ = try await pin(root, true)
  _ = try await pin(comment, true)
  let again = try await pin(root, true)
  guard again.b("same") else { throw Problem("pin replay changed order") }
  for i in 1...63 { _ = try await post("Гость \(i)") }
  let last = try await post("Всем до вечера!")
  m.sync()
  try await wait("sync") { m.history(id).last?.seq == last }
  m.apply(try await m.api("sync"))
  m.show(id)
  m.drafts[id] = "Захвачу свечи"
  window.setContentSize(NSSize(width: 750, height: 530))
  let mark = m.current.obj("messagePin")
  guard mark.seq == comment, mark.i("count") == 2, mark.i("thread") == root,
    m.book.message(comment) == nil, m.book.message(root) == nil
  else { throw Problem("missing cold pin") }
  await snap("mac-message-pin")
  m.openMessagePin()
  try await wait("thread jump") {
    m.inDiscussion && m.jump?.source == .pin && m.jump?.highlight == comment
      && !m.discussion.loading
  }
  let oldSearch = m.conversationSearch
  m.backFromMessage()
  try await wait("thread return") {
    !m.inDiscussion && m.conversationSearch != nil && m.conversationSearch !== oldSearch
  }
  m.showMessagePins()
  try await wait("all pins") {
    m.conversationSearch?.items.map(\.seq) == [comment, root] && m.searchThread
  }
  await snap("mac-message-pin-list")
  _ = try await m.api("delete", ["room": id, "seq": comment])
  try await wait("remove comment") {
    m.current.obj("messagePin").seq == root && m.conversationSearch?.items.map(\.seq) == [root]
  }
  m.searchThread = false
  m.openMessagePin()
  try await wait("root jump") {
    m.jump?.source == .pin && m.jump?.highlight == root && !m.inDiscussion
  }
  m.backFromMessage()
  _ = try await pin(root, false)
  try await wait("unpin") { m.current["messagePin"] == nil }
  guard m.drafts[id] == "Захвачу свечи" && m.jump == nil else {
    throw Problem("pin discarded draft")
  }
}

@MainActor private func checkLater(_ m: Model, snap: (String) async -> Void) async throws {
  func wait(_ label: String, _ ok: () -> Bool) async throws {
    for _ in 0..<100 {
      if ok() { return }
      try await Task.sleep(for: .milliseconds(40))
    }
    throw Problem("later " + label)
  }
  let window = App.delegate.window!
  let previous = window.contentView!.frame.size
  let chat = m.room
  let folder = m.folder
  let friend = m.users.first(where: { $0.id != m.me })!
  let id = try await m.api("chat", ["title": "Летний маршрут", "ids": [friend.id]]).id
  defer {
    m.drafts[id] = nil
    m.folder = folder
    m.show(chat)
    m.notice = ""
    window.setContentSize(previous)
  }
  let root = try await m.api(
    "send", ["text": "Куда поедем в июле?", "room": id, "cid": UUID().uuidString]
  ).seq
  let reply = try await m.api(
    "send", ["text": "Поедем на Байкал", "thread": root, "room": id, "cid": UUID().uuidString]
  ).seq
  let last = try await m.api(
    "send", ["text": "Берём палатки", "room": id, "cid": UUID().uuidString]
  ).seq
  m.sync()
  try await wait("fixture") { m.history(id).last?.seq == last }
  m.notice = ""
  m.show(id)
  m.drafts[id] = "Захвачу карту"
  let stale = m.current
  var attempts = 0
  m.inspectResponse = { op in
    guard op == "later" else { return }
    attempts += 1
    if attempts == 1 { throw URLError(.networkConnectionLost) }
  }
  defer { m.inspectResponse = nil }
  try await m.setLater(m.current, seq: root)
  m.inspectResponse = nil
  guard attempts == 2 else { throw Problem("missing later retry") }
  try await wait("mark") { m.current.laterMark.seq == root }
  guard !m.folders.contains(where: { $0.id == laterTabID }),
    m.chatTabs.contains(where: { $0.id == laterTabID })
  else { throw Problem("later virtual folder") }
  m.openLater(m.current)
  try await wait("main") { m.jump?.highlight == root }
  m.backFromMessage()
  m.menuSeq = last
  window.setContentSize(NSSize(width: 750, height: 530))
  await snap("mac-small-later-menu")
  m.menuSeq = 0
  try await m.setLater(m.current, seq: reply)
  try await wait("comment") { m.current.laterMark.seq == reply }
  do {
    try await m.setLater(stale, seq: 0)
    throw Problem("stale mark accepted")
  } catch let error as Problem where error.message.contains("другом устройстве") {}
  m.folder = laterTabID
  guard m.visible.map(\.id) == [id], m.laterPreview(m.current).contains("Байкал") else {
    throw Problem("missing later room")
  }
  await snap("mac-small-later")
  m.openLater(m.current)
  try await wait("target") {
    m.inDiscussion && m.jump?.highlight == reply && !m.discussion.loading
      && m.jump?.source == .later
  }
  await snap("mac-later-reply")
  m.backFromMessage()
  guard !m.inDiscussion, m.jump == nil, m.drafts[id] == "Захвачу карту",
    m.current.laterMark.seq == reply
  else { throw Problem("return to chat and draft") }
  try await m.setLater(m.current, seq: 0)
  try await wait("clear") { m.current.laterMark.isEmpty && m.folder == "all" }
}

@MainActor private func checkMessageLinks(_ m: Model, snap: (String) async -> Void) async throws {
  func wait(_ step: String, _ valid: () -> Bool) async throws {
    for _ in 0..<100 {
      if valid() { return }
      try await Task.sleep(for: .milliseconds(40))
    }
    throw Problem("message links: " + step + " / " + m.notice)
  }
  let app = App.delegate.window!
  let size = app.contentView!.frame.size
  let previous = m.room
  let draft = m.drafts["general"]
  let friend = m.users.first(where: { $0.id != m.me })!
  let id = try await m.api("chat", ["title": "Летний театр", "ids": [friend.id]]).id
  let gate = DelayedResponse("locate")
  defer {
    m.inspectResponse = nil
    gate.release()
    m.notice = ""
    m.drafts["general"] = draft
    m.drafts[id] = nil
    m.show(previous)
    app.setContentSize(size)
  }
  let seq = try await m.api(
    "send", ["text": "У входа в 19:30", "room": id, "cid": UUID().uuidString]
  ).seq
  let post = try await m.api(
    "send", ["text": "Захвачу прожектор", "room": id, "thread": seq, "cid": UUID().uuidString]
  ).seq
  m.sync()
  try await wait("room") { !m.chat(id).isEmpty }
  guard let urlString = m.addressForMessage(["seq": post, "room": id]),
    let url = URL(string: urlString),
    urlString == m.base + "/#m/" + m.workspaceID + "/" + String(post),
    !urlString.contains(id), m.localMessageAddress(url),
    !m.localMessageAddress(URL(string: "https://example.org/#m/" + m.workspaceID + "/1")!),
    m.referenceIn(["text": urlString + " ещё текст"]) == nil,
    m.addressForMessage(["seq": seq, "room": id, "deleted": true]) == nil,
    m.addressForMessage(["seq": seq, "room": m.me]) == nil
  else { throw Problem("message link fields") }
  let login = Model()
  login.discover(m.base + "/#m/" + UUID().uuidString + "/1")
  try await wait("foreign pasted link") { login.notice.contains("пространство") }
  guard login.pendingMessageURL == nil, login.page != "profile" else {
    throw Problem("foreign link selected a profile")
  }
  login.discover(urlString)
  try await wait("pasted login link") { login.page == "profile" }
  guard login.pendingMessageURL == url, login.me.isEmpty else { throw Problem("pasted link lost") }
  login.disconnect()
  let pointer = try await m.api(
    "send", ["text": urlString, "room": "general", "cid": UUID().uuidString]
  ).seq
  m.notice = ""
  m.openChat("general")
  m.drafts["general"] = "Отправлю вечером"
  m.drafts[id] = "Займу места"
  m.sync()
  try await wait("reference") { m.history("general").last?.seq == pointer }
  guard let item = m.history("general").last, m.referenceIn(item) == url else {
    throw Problem("reference button")
  }
  let inline = m.messageText(["text": "Смотрите здесь " + urlString])
  guard inline.runs.contains(where: { $0.link == url }) else {
    throw Problem("native inline link not detected")
  }
  app.setContentSize(NSSize(width: 750, height: 530))
  await snap("mac-message-link")
  m.menuSeq = pointer
  await snap("mac-message-link-menu")
  m.menuSeq = 0
  _ = m.openMention(url, item: item)
  try await wait("comment") {
    m.room == id && m.inDiscussion && !m.discussion.loading && m.jump?.highlight == post
      && m.jump?.source == .link
  }
  await snap("mac-message-link-target")
  m.backFromMessage()
  guard m.room == id, !m.inDiscussion, m.drafts["general"] == "Отправлю вечером",
    m.drafts[id] == "Займу места"
  else { throw Problem("draft after link") }
  m.followMessageAddress(URL(string: m.base + "/#m/" + UUID().uuidString + "/1")!)
  guard m.notice.contains("другое пространство") else { throw Problem("different workspace") }
  m.notice = ""
  m.inspectResponse = { try await gate.inspect($0) }
  m.followMessageAddress(url)
  try await wait("hold") { gate.held }
  m.show("general")
  m.inspectResponse = nil
  gate.release()
  try await Task.sleep(for: .milliseconds(180))
  guard m.jump == nil, m.notice.isEmpty, m.room == "general" else {
    throw Problem("link after navigation")
  }
  m.pendingMessageURL = url
  m.connect()
  try await wait("link after login") {
    m.connected && m.pendingMessageURL == nil && m.room == id && m.jump?.highlight == post
  }
  m.show("general")
  _ = try await m.api("delete", ["room": id, "seq": post])
  m.followMessageAddress(url)
  try await wait("deleted") { m.notice.contains("удалено") }
  guard m.jump == nil, m.room == "general" else { throw Problem("unavailable link changed room") }
}

@MainActor private func checkWithdrawal(_ host: Model) async throws {
  let guest = Model()
  func wait(_ why: String, _ ready: () -> Bool) async throws {
    for _ in 0..<200 {
      if ready() { return }
      try await Task.sleep(for: .milliseconds(35))
    }
    throw Problem("join cancellation " + why + " " + guest.notice)
  }
  let user = "temporary_join"
  func pending() -> [Obj] { host.state.list("tickets").filter { $0.s("nick") == user } }
  guest.discover(host.base)
  try await wait("discovery") { guest.page == "profile" }
  var claims = 0
  var attempts = 0
  guest.inspectResponse = { operation in
    if operation == "claim" {
      claims += 1
      if claims == 1 { throw URLError(.networkConnectionLost) }
    }
    if operation == "cancelJoin" {
      attempts += 1
      if attempts == 1 { throw URLError(.networkConnectionLost) }
    }
  }
  defer { guest.inspectResponse = nil }
  guest.join("Проверка", user, false)
  guest.join("Проверка", user, false)
  try await wait("request") { guest.page == "claim" && !pending().isEmpty }
  guard let request = guest.challenge, request.canCancel, pending().count == 1,
    pending().first?.s("code") == request.code, request.end.timeIntervalSinceNow > 165
  else { throw Problem("join ticket mismatch") }
  try await wait("temporary offline") { request.phase == .offline }
  try await wait("resumed") { request.phase == .waiting && claims == 2 }
  request.cancel()
  try await wait("receipt lost") { request.phase == .retry && pending().isEmpty }
  try await Task.sleep(for: .milliseconds(1250))
  guard claims == 2, attempts == 1 else { throw Problem("withdrawn ticket still polled") }
  request.cancel()
  try await wait("cancelled") { guest.challenge == nil && guest.page == "profile" }
  guard attempts == 2, guest.me.isEmpty, host.connected else {
    throw Problem("wrong session after cancel")
  }
}

@MainActor private func checkPlaybackBar(_ m: Model, snap: (String) async -> Void) async throws {
  let sound = MediaAudio.shared
  let window = App.delegate.window!
  let size = window.contentView!.frame.size
  defer {
    sound.stop()
    window.setContentSize(size)
    m.show("general")
  }
  func wait(_ why: String, _ ready: () -> Bool) async throws {
    for _ in 0..<195 {
      if ready() { return }
      try await Task.sleep(for: .milliseconds(40))
    }
    throw Problem("playback bar " + why + " " + sound.problem)
  }
  guard let user = m.users.first(where: { $0.s("nick") == "lev" }) else {
    throw Problem("player user")
  }
  let id = try await m.api("chat", ["title": "Аудиогиды", "ids": [user.id]]).id
  m.sync()
  try await wait("room") { !m.chat(id).isEmpty }
  func recording(_ title: String) async throws -> Obj {
    m.show(id)
    let file = FileManager.default.temporaryDirectory.appendingPathComponent(
      UUID().uuidString + ".m4a")
    defer { try? FileManager.default.removeItem(at: file) }
    try makeAudioFixture(file, silentLoops: 14)
    m.upload(file, temporaryName: title)
    try await wait("upload") { m.history(id).contains { $0.s("filename") == title } }
    guard let item = m.history(id).first(where: { $0.s("filename") == title }) else {
      throw Problem("no track")
    }
    sound.toggle(item, model: m)
    m.show("general")
    try await wait("playing after change") { sound.playing && sound.elapsed > 0.15 }
    guard sound.dockItem?.seq == item.seq, sound.duration > 25 else {
      throw Problem("dock not visible")
    }
    return item
  }
  let first = try await recording("Набережная.m4a")
  sound.toggle(first, model: m)
  let initial = sound.elapsed
  sound.skip(10, item: first, model: m)
  guard abs(sound.elapsed - initial - 10) < 0.2, !sound.playing else { throw Problem("forward") }
  sound.skip(-10, item: first, model: m)
  guard abs(sound.elapsed - initial) < 0.2 else { throw Problem("rewind") }
  sound.seek(0.56, item: first, model: m)
  await snap("mac-player")
  window.setContentSize(NSSize(width: 750, height: 530))
  m.openPlaybackSource(first)
  try await wait("jump") {
    m.room == id && m.jump?.items.contains(where: { $0.seq == first.seq }) == true
  }
  guard sound.dockItem?.seq == first.seq, abs(sound.fraction - 0.56) < 0.03 else {
    throw Problem("source reset")
  }
  await snap("mac-player-source")
  m.show("general")
  _ = try await m.api("delete", ["room": id, "seq": first.seq])
  m.sync()
  try await wait("removed") { sound.dockItem == nil && sound.active.isEmpty }
  _ = try await recording("Переулки.m4a")
  try await m.leaveGroup(m.chat(id), successor: user.id)
  try await wait("access revoked") { sound.active.isEmpty && !sound.playing && m.chat(id).isEmpty }
}

@MainActor private func checkBatch(_ m: Model, snap: (String) async -> Void) async throws {
  let old = m.room
  let files = FileManager.default
  let dir = m.home.appendingPathComponent(UUID().uuidString, isDirectory: true)
  try files.createDirectory(at: dir, withIntermediateDirectories: true)
  let photo = dir.appendingPathComponent("Берег.png")
  let blank = dir.appendingPathComponent("Пустой.txt")
  let rest = [
    "Адрес встречи", "Маршрут", "Не нужен", "Кадр первый", "Кадр второй", "Повтор", "Лишний",
  ].map { dir.appendingPathComponent($0 + ".txt") }
  guard let path = ProcessInfo.processInfo.environment["SAMPLE"],
    let peer = m.users.first(where: { $0.id != m.me })
  else { throw Problem("batch fixtures") }
  try files.copyItem(at: URL(fileURLWithPath: path), to: photo)
  try Data().write(to: blank)
  for file in rest { try Data(file.lastPathComponent.utf8).write(to: file) }
  let room = try await m.api("chat", ["title": "Фотопрогулка", "ids": [peer.id]]).id
  defer {
    m.inspectResponse = nil
    m.modal = ""
    m.show(old)
    try? files.removeItem(at: dir)
  }
  func wait(_ reason: String, _ predicate: () -> Bool) async throws {
    for _ in 0..<250 {
      if predicate() { return }
      try await Task.sleep(for: .milliseconds(35))
    }
    await snap("mac-batch-error")
    throw Problem("batch " + reason)
  }
  let anchor = try await m.api(
    "send", ["room": room, "text": "Где встречаемся завтра?", "cid": UUID().uuidString]
  ).seq
  try await wait("open group") { m.history(room).contains(where: { $0.seq == anchor }) }
  m.show(room)
  guard let root = m.history(room).first(where: { $0.seq == anchor }) else {
    throw Problem("batch anchor")
  }
  m.drafts[room] = "Фото и маршрут"
  m.respond(root, quote: "завтра")
  guard m.attachFiles([blank, photo]), let invalid = m.uploadReview, !invalid.issue.isEmpty else {
    throw Problem("empty file")
  }
  m.modal = ""
  guard m.attachFiles(Array(repeating: photo, count: 11)), m.uploadReview?.issue.isEmpty == false
  else { throw Problem("attachment limit") }
  m.modal = ""
  guard m.documentTickets[room] == nil, m.drafts[room] == "Фото и маршрут",
    m.attachFiles([rest[0], photo, rest[1], rest[2]]), var review = m.uploadReview
  else { throw Problem("review") }
  review.move(1, -1)
  review.choices.removeLast()
  m.uploadReview = review
  await snap("mac-batch-review")
  var attempts = 0
  m.inspectResponse = { op in
    if op == "upload" {
      attempts += 1
      if attempts == 2 { throw URLError(.networkConnectionLost) }
    }
  }
  m.sendReviewed(review)
  try await wait("missing retry") { !m.uploading && m.failedUploads[room] != nil }
  guard m.transferHere?.displayName.hasPrefix("2 из 3") == true, m.drafts[room] == "",
    m.reply.isEmpty
  else { throw Problem("batch progress") }
  await snap("mac-batch-retry")
  m.drafts[room] = "После отправки"
  m.show(m.me)
  m.retryUpload(key: room)
  try await wait("restart") {
    m.history(room).filter { !$0.s("filename").isEmpty }.count >= 3 && !m.uploading
  }
  let sent = m.history(room).filter { !$0.s("filename").isEmpty }.sorted { $0.seq < $1.seq }
  guard sent.map({ $0.s("filename") }) == [photo, rest[0], rest[1]].map(\.lastPathComponent),
    sent[0].i("reply") == anchor, sent[0].s("quote") == "завтра",
    sent[0].s("text") == "Фото и маршрут",
    sent.dropFirst().allSatisfy({ $0.s("text").isEmpty && $0.i("reply") == 0 }),
    attempts == 4, m.drafts[room] == "После отправки", m.room == m.me
  else { throw Problem("batch payload or duplicate") }
  m.show(room)
  m.openDiscussion(root)
  let key = m.draftKey
  m.drafts[key] = "Ответ"
  guard m.attachFiles([rest[2], rest[3], rest[4]]), let second = m.uploadReview else {
    throw Problem("batch in thread")
  }
  attempts = 1
  m.sendReviewed(second)
  try await wait("failure in thread") { !m.uploading && m.failedUploads[key] != nil }
  let failed = m.failedUploads[key]!
  m.drafts[key] = "Другое"
  m.drafts[key] = "Ответ"
  m.skipFile(failed)
  m.skipFile(failed)
  try await wait("skip once") {
    !m.uploading && m.discussion.comments.filter { !$0.s("filename").isEmpty }.count >= 2
  }
  let pair = m.discussion.comments.filter { !$0.s("filename").isEmpty }
  guard pair.map({ $0.s("filename") }) == [rest[3], rest[4]].map(\.lastPathComponent),
    pair[0].s("text") == "Ответ", pair[1].s("text").isEmpty,
    pair.allSatisfy({ $0.i("thread") == anchor }),
    m.drafts[key] == "Ответ", m.drafts[room] == "После отправки"
  else { throw Problem("lost caption, retyped draft or thread") }
  attempts = 1
  guard m.attachFiles([rest[5], rest[6]]), let final = m.uploadReview else {
    throw Problem("batch to cancel")
  }
  m.sendReviewed(final)
  try await wait("final failure") { !m.uploading && m.failedUploads[key] != nil }
  m.dismissTransfer()
  try await wait("cleanup") { m.uploadCancellations.isEmpty }
  guard m.transferHere == nil, attempts == 2, m.drafts[key] == "Ответ",
    m.documentTickets[key] == nil,
    ([photo] + rest).allSatisfy({ files.fileExists(atPath: $0.path) })
  else { throw Problem("batch cancellation") }
  m.drafts[key] = ""
  m.closeDiscussion()
  m.drafts[room] = ""
}

@MainActor private func checkChatPhoto(_ m: Model, snap: (String) async -> Void) async throws {
  let original = m.prefs.obj("chatStyle")
  let previous = m.room
  let mode = m.prefs.i("theme")
  let window = App.delegate.window!
  let size = window.contentView!.frame.size
  m.show("general")
  let root = m.wallDirectory
  defer {
    m.clearUserPhotos()
    m.modal = ""
    m.pref("chatStyle", original)
    m.pref("theme", mode)
    m.show(previous)
    window.setContentSize(size)
  }
  guard !root.path.hasPrefix(m.storage.path + "/"),
    let asset = Bundle.main.url(forResource: "wall-grove", withExtension: "jpg"),
    let bad = Bundle.main.url(forResource: "THIRD-PARTY", withExtension: "txt")
  else { throw Problem("wallpaper inputs") }
  let before = m.activeDesign
  try await m.usePhoto(asset)
  m.adjustPhoto {
    $0.blur = 3
    $0.brightness = 73
    $0.position = 34
  }
  let picture = m.photoFolder(m.room).appendingPathComponent("photo.jpg")
  guard let photo = m.shownPhoto, max(photo.image.width, photo.image.height) <= 2048,
    photo.options.brightness == 73,
    m.activeDesign == before, m.readingSurface,
    FileManager.default.fileExists(atPath: picture.path),
    m.activeDesign.fields["brightness"] == nil
  else { throw Problem("local wallpaper not isolated") }
  var rejected = false
  do { try await m.usePhoto(bad) } catch { rejected = true }
  guard rejected, m.shownPhoto?.options.position == 34 else {
    throw Problem("invalid wallpaper replaced original")
  }
  m.pref("theme", 1)
  window.setContentSize(NSSize(width: 1150, height: 740))
  await snap("mac-custom-wall")
  m.modal = "style"
  await snap("mac-custom-wall-options")
  m.modal = ""
  m.pref("theme", 0)
  window.setContentSize(NSSize(width: 750, height: 530))
  await snap("mac-small-wall")
  m.navigate(1)
  guard m.localPhoto == nil else { throw Problem("photo crossed conversations") }
  m.show("general")
  for _ in 0..<100 where m.shownPhoto == nil { try await Task.sleep(for: .milliseconds(35)) }
  guard m.shownPhoto?.options.position == 34, m.shownPhoto?.options.blur == 3 else {
    throw Problem("photo reload")
  }
  m.updateStyle(["background": "ocean"], in: m.room)
  guard m.shownPhoto == nil, m.localPhoto != nil else { throw Problem("preset visibility") }
  m.adjustPhoto { $0.visible = true }
  m.clearPhoto("general")
  guard m.localPhoto == nil, !FileManager.default.fileExists(atPath: picture.path) else {
    throw Problem("remove local wallpaper")
  }
  try await m.usePhoto(asset)
  m.show("general")
  m.clearUserPhotos()
  guard m.localPhoto == nil, !FileManager.default.fileExists(atPath: root.path) else {
    throw Problem("profile photo cleanup")
  }
}

@MainActor private func checkMyThemes(_ m: Model, snap: (String) async -> Void) async throws {
  let previous = m.prefs.obj("chatStyle")
  let oldRoom = m.room
  let gate = DelayedResponse("themeLibrary")
  defer {
    m.inspectResponse = nil
    gate.release()
    m.modal = ""
    m.pref("chatStyle", previous)
    m.show(oldRoom)
  }
  m.show("general")
  guard let revision = m.themeRevision,
    let wind = ChatDesign.presets.first(where: { $0.design.motionFX.kind == "wind" })?.design,
    let still = ChatDesign.presets.first(where: {
      $0.design.font == "mono" && $0.design.motionFX.kind == "none"
    })?.design
  else { throw Problem("theme capability") }
  let id = UUID().uuidString
  let command: Obj = ["id": id, "mode": "create", "title": "Утро на воде", "design": wind.fields]
  m.inspectResponse = { try await gate.inspect($0) }
  let task = Task { try await m.themes(command) }
  for _ in 0..<100 where !gate.held { try await Task.sleep(for: .milliseconds(30)) }
  guard gate.held else { throw Problem("did not intercept theme confirmation") }
  gate.release()
  let first = try await task.value
  m.inspectResponse = nil
  var library = ThemeLibrary()
  library.receive(first)
  guard library.version == revision + 1, library.items.filter({ $0.id == id }).count == 1,
    let original = library.items.first, original.id == id, original.design == wind
  else { throw Problem("lost confirmation duplicated theme") }
  m.updateStyle(wind.fields, in: m.room)
  for _ in 0..<120 where m.prefTask != nil || m.themeRevision != library.version {
    try await Task.sleep(for: .milliseconds(30))
  }
  guard m.themeRevision == library.version, m.activeDesign == wind else {
    throw Problem("library did not sync")
  }
  m.modal = "style"
  try await Task.sleep(for: .milliseconds(250))
  await snap("mac-my-themes")
  let rename = try await m.themes([
    "id": id, "mode": "rename", "title": "Под летний дождь", "version": original.version,
  ])
  library.receive(rename)
  library.receive(first)
  guard library.items.first?.title == "Под летний дождь" else {
    throw Problem("late list replaced rename")
  }
  let update = try await m.themes([
    "id": id, "mode": "replace", "version": library.version, "design": still.fields,
  ])
  library.receive(update)
  guard let saved = library.items.first, saved.design == still, m.activeDesign == wind else {
    throw Problem("replace changed unrelated chat")
  }
  m.updateStyle(saved.design.fields, in: m.room)
  for _ in 0..<120 where m.prefTask != nil { try await Task.sleep(for: .milliseconds(30)) }
  library.receive(try await m.themes(["id": id, "mode": "remove", "version": saved.version]))
  library.receive(update)
  guard !library.items.contains(where: { $0.id == id }), m.activeDesign == still else {
    throw Problem("deletion or restored motion")
  }
}

@MainActor private func checkFields(_ m: Model, snap: (String) async -> Void) async throws {
  let previousFocus = m.testWindowActive
  m.testWindowActive = true
  defer { m.testWindowActive = previousFocus }
  let old = m.baseStyle
  let theme = m.prefs["theme"] as? Int ?? 1
  let window = App.delegate.window!
  let size = App.delegate.window!.contentView!.frame.size
  defer {
    m.modal = ""
    m.pref("chatStyle", old)
    m.pref("theme", theme)
    window.setContentSize(size)
  }
  guard MotionFX.kinds.count == MotionFX.labels.count, Set(MotionFX.kinds).count == 7 else {
    throw Problem("motion choices")
  }
  m.show("general")
  window.setContentSize(NSSize(width: 1020, height: 700))
  for kind in ["relief", "wind"] {
    guard let preset = ChatDesign.presets.first(where: { $0.design.motionFX.kind == kind }),
      ChatDesign(settings: preset.design.fields) == preset.design
    else { throw Problem("design round trip") }
    m.updateStyle(preset.design.fields, in: m.room, replace: true)
    for light in [false, true] {
      m.pref("theme", light ? 0 : 1)
      try await Task.sleep(for: .milliseconds(370))
      guard m.activeDesign.motionFX.kind == kind, m.activeDesign.presetName == preset.name else {
        throw Problem("motion style change")
      }
      // A valid style alone is not enough. If the unread list is longer
      // than the viewport, at least one real message must still intersect it.
      for _ in 0..<24 where m.pendingMain && m.visibleMain.isEmpty {
        try await Task.sleep(for: .milliseconds(45))
      }
      guard !m.timeline.isEmpty, !m.pendingMain || !m.visibleMain.isEmpty else {
        throw Problem("no visible rows after changing motion or appearance")
      }
      await snap("mac-field-" + kind + (light ? "-light" : "-dark"))
    }
  }
  m.pref("theme", 1)
  m.modal = "style"
  await snap("mac-field-grid")
}

@MainActor private func checkMotionPause() throws {
  guard !MotionWindow().running,
    !MotionWindow(visible: true, focused: false).running,
    !MotionWindow(visible: false, focused: true).running,
    MotionWindow(visible: true, focused: true, lowPower: true).running
  else { throw Problem("Unfocused or occluded window drawing motion") }
  let clock = MotionTime()
  func near(_ value: Double, _ expected: Double) -> Bool { abs(value - expected) < 0.000_001 }
  guard clock.step(200, paused: false) == 0, near(clock.step(200.04, paused: false), 0.04),
    clock.step(500, paused: true) == 0, clock.step(530, paused: true) == 0,
    clock.step(45_000, paused: false) == 0,
    near(clock.elapsed, 0.04), near(clock.step(45_000.04, paused: false), 0.04),
    clock.step(1, paused: false) == 0, near(clock.step(601, paused: false), 0.08)
  else { throw Problem("Background timeline jumped after focus or clock change") }
  clock.pause()
  guard clock.step(301_100, paused: false) == 0, near(clock.elapsed, 0.16)
  else { throw Problem("Silent pause advanced the animation") }
}

@MainActor private func checkLocalDay() throws {
  let parse = ISO8601DateFormatter()
  func clock(_ raw: String, _ zone: String) -> ChatClock {
    ChatClock(now: parse.date(from: raw)!, zone: TimeZone(identifier: zone)!)
  }
  func stamp(_ clock: ChatClock, _ raw: String) -> ChatClock.Stamp {
    clock.stamp(["time": raw])
  }
  let moscow = clock("2026-12-26T01:00:00Z", "Europe/Moscow")
  let before = stamp(moscow, "2026-12-25T20:59:59.999999999Z")
  let after = stamp(moscow, "2026-12-25T21:00:00.000000003Z")
  let prior = stamp(moscow, "2026-12-25T23:59:00Z")
  let sameDay = stamp(moscow, "2026-12-26T00:00:00Z")
  guard before.time == "23:59", before.day == "Вчера", after.time == "00:00",
    after.day == "Сегодня",
    before.key != after.key, !after.joins(before), prior.key == sameDay.key, sameDay.joins(prior),
    !stamp(moscow, "2026-12-26T00:03:00Z").joins(sameDay),
    stamp(moscow, "2025-12-24T15:00:00Z").day == "24 декабря 2025",
    stamp(moscow, "2026-12-24T15:00:00Z").day == "24 декабря",
    stamp(moscow, "").time.isEmpty, stamp(moscow, "wrong date").full.isEmpty
  else {
    throw Problem("Moscow date boundary or 3-minute group")
  }
  let california = clock("2026-11-02T07:50:00Z", "America/Los_Angeles")
  let early = stamp(california, "2026-11-01T08:15:00Z")
  let repeated = stamp(california, "2026-11-01T09:15:00Z")
  guard early.time == "01:15", early.time == repeated.time, early.key == repeated.key,
    !repeated.joins(early),
    stamp(california, "2026-11-01T06:59:59Z").day == "Вчера"
  else {
    throw Problem("clock fall back")
  }
  let island = clock("2027-01-01T01:00:00Z", "Pacific/Kiritimati")
  let newYear = stamp(island, "2026-12-31T10:00:00Z")
  guard newYear.day == "Сегодня", newYear.time == "00:00",
    newYear.full == "1 января 2027, 00:00", stamp(island, "2026-12-31T09:59:59Z").day == "Вчера"
  else {
    throw Problem("new year at UTC+14")
  }
}

@MainActor private func checkHistoryIndex() throws {
  let m = Model()
  let count = 83
  let size = 60
  var rooms = [Obj]()
  var history = [Obj]()
  for index in 0..<count {
    let id = "group-\(index)"
    rooms.append([
      "id": id, "title": "Беседа \(index)", "kind": "group", "seen": 10000, "got": 10000,
    ])
    for offset in 1...size {
      let seq = index * size + offset
      history.append(["room": id, "seq": seq, "uid": "author", "text": "Реплика \(seq)"])
    }
  }
  m.state = ["me": "reader", "rooms": rooms, "users": [["id": "author", "name": "Мария"] as Obj]]
  m.merge(history.reversed(), full: true)
  let id = "group-0"
  guard m.messages.count == count * size, m.visible.map(\.id) == rooms.reversed().map(\.id),
    m.history(id).map(\.seq) == Array(1...60), m.book.message(7)?.s("text") == "Реплика 7",
    m.book.message(0) == nil, m.book.message(count * size + 1) == nil,
    m.user("author").s("name") == "Мария", m.chat(id).s("title") == "Беседа 0"
  else { throw Problem("initial history index") }

  var latest = history[59]
  latest["deleted"] = true
  var root = history[3]
  root["comments"] = 1
  root["deleted"] = true
  var hidden = root
  hidden["contextOnly"] = true
  let reply: Obj = ["room": id, "seq": 8000, "thread": 4, "text": "Здесь"]
  m.merge([reply, latest, root, hidden])
  guard m.visible.first?.id == id, m.lastPreview(in: id)?.seq == 8000,
    m.history(id).map(\.seq) == Array(1...59), m.book.message(4)?.b("contextOnly") == false,
    m.book.rooms[id]?.loaded == 61, m.entries(id).last?.i("thread") == 4
  else { throw Problem("deleted root, hidden parent and latest comment") }
  let generation = m.book.generation
  var edited = reply
  edited["text"] = "В другом месте"
  m.merge([edited])
  guard m.lastPreview(in: id)?.s("text") == "В другом месте" else {
    throw Problem("edited preview")
  }
  m.merge(m.book.historyRows([reply, history[59], history[60]], room: id, stale: true))
  guard m.book.message(8000)?.s("text") == "В другом месте",
    m.book.message(60)?.b("deleted") == true, m.book.generation == generation,
    m.book.historyRows([history[60]], room: id, stale: true).isEmpty
  else { throw Problem("history after edit and deletion") }
  edited["deleted"] = true
  m.merge([edited])
  guard m.lastPreview(in: id)?.seq == 59, m.visible.last?.id == id,
    m.entries(id).last?.seq == 8000
  else { throw Problem("deleted preview and delivery cursor") }

  m.state["rooms"] = Array(rooms.dropFirst())
  m.merge([], removed: [id])
  m.merge([root, reply])
  guard m.book.rooms[id] == nil, m.chat(id).isEmpty, m.book.message(4) == nil,
    m.messages.count == (count - 1) * size
  else { throw Problem("late history after leaving a group") }
  m.state["rooms"] = rooms
  m.merge([reply, hidden], full: true)
  guard m.book.rooms[id]?.oldestLoaded == 8000, m.book.rooms[id]?.loaded == 1,
    m.book.message(100) == nil
  else { throw Problem("full replacement and context only") }
  let promoted = m.book.historyRows([history[3]], room: id, stale: true)
  guard m.book.generation != generation, promoted.first?.b("deleted") == true,
    promoted.first?.b("contextOnly") == false
  else { throw Problem("full resync and parent promotion") }
  m.merge([history[6]])
  m.merge([history[0], root, history[5], history[1], hidden])
  guard m.messages.map(\.seq) == [1, 2, 4, 6, 7, 8000],
    m.history(id).map(\.seq) == [1, 2, 4, 6, 7],
    m.book.rooms[id]?.loaded == 6, m.book.rooms[id]?.oldestLoaded == 1
  else { throw Problem("overlapping pages, gap and duplicates") }
}

@MainActor private func checkLateHistory(_ m: Model) async throws {
  let previous = m.room
  let other = m.users.first { $0.id != m.me }!
  let id = try await m.api("chat", ["title": "Репетиция", "ids": [other.id]]).id
  func send(_ text: String) async throws -> Int {
    try await m.api("send", ["text": text, "room": id, "cid": UUID().uuidString]).seq
  }
  func wait(_ step: String, _ ready: () -> Bool) async throws {
    for _ in 0..<100 {
      if ready() { return }
      try await Task.sleep(for: .milliseconds(40))
    }
    throw Problem("history timing " + step)
  }
  let gate = DelayedResponse("history")
  defer {
    gate.release()
    m.inspectResponse = nil
    m.drafts[id] = nil
    m.show(previous)
  }
  let first = try await send("Ещё до премьеры")
  let edited = try await send("Собираемся у театра")
  let deleted = try await send("Это можно удалить")
  let last = try await send("Буду около семи")
  m.sync()
  try await wait("initial") { m.book.message(first) != nil && m.book.message(last) != nil }
  m.show(id)
  m.drafts[id] = "Пусть останется здесь"
  m.inspectResponse = { op in
    // Pause a real, successful response until two newer revisions arrive.
    try? await gate.inspect(op)
  }
  let page = Task { await m.loadEarlier(before: last) }
  try await wait("request") { gate.held }
  _ = try await m.api(
    "edit",
    ["room": id, "seq": edited, "text": "Встречаемся у метро", "baseText": "Собираемся у театра"])
  _ = try await m.api("delete", ["room": id, "seq": deleted])
  let newest = try await send("Я на месте")
  m.sync()
  try await wait("edit and delete") {
    m.book.message(edited)?.s("text") == "Встречаемся у метро"
      && m.book.message(deleted)?.b("deleted") == true && m.lastPreview(in: id)?.seq == newest
  }
  m.inspectResponse = nil
  gate.release()
  let ended = await page.value
  guard ended == true, m.history(id).map(\.seq) == [first, edited, last, newest],
    m.book.message(edited)?.s("text") == "Встречаемся у метро",
    m.book.message(deleted)?.b("deleted") == true, m.drafts[id] == "Пусть останется здесь"
  else {
    throw Problem("older page revived an edit or deletion")
  }
}

@MainActor private func checkForward(_ m: Model, snap: (String) async -> Void) async throws {
  guard let lev = m.users.first(where: { $0.s("nick") == "lev" }),
    let yana = m.users.first(where: { $0.s("nick") == "yana" })
  else { throw Problem("missing participants") }
  let group = try await m.api("chat", ["title": "Билеты на концерт", "ids": [lev.id]]).id
  let source = "general"
  let draft = m.drafts[source]
  let previous = App.delegate.window!.contentView!.frame.size
  let window = App.delegate.window!
  defer {
    m.inspectResponse = nil
    m.notice = ""
    window.setContentSize(previous)
    m.drafts[source] = draft
    m.show(source)
  }
  m.show(source)
  m.drafts[source] = "Сохранить черновик"
  var ids = [Int]()
  for line in ["Концерт в пятницу", "Собираемся у входа"] {
    ids.append(
      try await m.api("send", ["room": source, "text": line, "cid": UUID().uuidString]).seq)
  }
  m.sync()
  for _ in 0..<100 where !m.history(source).contains(where: { $0.seq == ids.last }) {
    try await Task.sleep(for: .milliseconds(35))
  }
  let items = m.history(source).filter { ids.contains($0.seq) }
  guard items.count == 2,
    let recipient = m.forwardTargets(source: source, query: "билеты на").first(where: {
      $0.id == group
    }),
    m.forwardTargets(source: source, query: "@YANA").contains(where: { $0.person == yana.id })
  else { throw Problem("forward targets") }
  m.menuSeq = items[1].seq
  await snap("mac-forward-menu")
  m.menuSeq = items[0].seq
  guard App.delegate.handle(3, [.shift, .command]), m.menuSeq == 0 else {
    throw Problem("forward shortcut")
  }
  guard let session = m.forwarding else { throw Problem("missing forward session") }
  for _ in 0..<100 where session.snapshot.isEmpty { try await Task.sleep(for: .milliseconds(40)) }
  guard session.choices.contains(where: { $0.seq == items[1].seq }), session.items.count == 1 else {
    throw Problem("missing adjacent messages")
  }
  session.marked = Set(session.ids)
  session.toggle(items[1].seq)
  await snap("mac-forward-multiple")
  await session.applySelection(m)
  guard session.items.count == 2, session.canHide else {
    throw Problem("forward preview \(session.issue)")
  }
  await snap("mac-forward-picker")
  session.select(recipient)
  session.comment = "Проверьте время"
  session.silent = true
  session.hideAuthor = true
  await snap("mac-forward-confirm")
  window.setContentSize(NSSize(width: 750, height: 530))
  await snap("mac-small-forward-confirm")
  _ = try await m.api("member", ["room": group, "id": yana.id, "role": "member"])
  m.sync()
  for _ in 0..<100 where !recipient.changed(m) { try await Task.sleep(for: .milliseconds(40)) }
  guard !session.canSend(m) else { throw Problem("forward to a stale group") }
  await snap("mac-small-forward-roster")
  session.select(m.forwardTargets(source: source, query: "Билеты").first(where: { $0.id == group }))
  guard session.canSend(m) else { throw Problem("missing refreshed group") }
  m.inspectResponse = { op in if op == "forward" { throw URLError(.networkConnectionLost) } }
  await session.send(m)
  m.inspectResponse = nil
  guard session.retry != nil, session.locked else { throw Problem("missing forward retry") }
  await snap("mac-small-forward-retry")
  let attempted = session.retry?.s("cid")
  m.inspectResponse = { op in
    if op == "forward" {
      let response = HTTPURLResponse(url: URL(string: m.base)!, statusCode: 200, httpVersion: nil, headerFields: nil)!
      _ = try m.check(Data("{".utf8), response)
    }
  }
  await session.send(m)
  m.inspectResponse = nil
  guard attempted != nil, session.retry?.s("cid") == attempted, session.locked else {
    throw Problem("truncated response lost forward receipt")
  }
  await session.send(m)
  guard m.forwarding == nil, m.modal.isEmpty, m.room == source,
    m.drafts[source] == "Сохранить черновик"
  else { throw Problem("source draft after forward") }
  for _ in 0..<100 where m.history(group).count < 3 { try await Task.sleep(for: .milliseconds(35)) }
  let result = m.history(group)
  guard result.count == 3,
    result.map({ $0.s("text") }) == ["Концерт в пятницу", "Собираемся у входа", "Проверьте время"],
    result.allSatisfy({ $0.b("silent") }),
    result.prefix(2).allSatisfy({
      !$0.editable && $0.b("forwarded") && $0.s("forwardAuthor").isEmpty
    }), !result[2].b("forwarded")
  else { throw Problem("wrong forward delivery") }
  m.notice = ""
  m.show(group)
  window.setContentSize(previous)
  await snap("mac-forward-arrival")
  let vote = try await m.api("send", [
    "cid": UUID().uuidString, "room": group, "text": "Во сколько собраться?",
    "options": ["В шесть", "В семь"],
  ]).seq
  _ = try await m.api("vote", ["room": group, "seq": vote, "index": 1])
  m.sync()
  for _ in 0..<100 where !m.history(group).contains(where: { $0.seq == vote }) {
    try await Task.sleep(for: .milliseconds(40))
  }
  guard let original = m.history(group).first(where: { $0.seq == vote }) else {
    throw Problem("missing poll")
  }
  m.beginForward([original])
  guard let poll = m.forwarding else { throw Problem("missing poll preview") }
  for _ in 0..<100 where poll.snapshot.isEmpty { try await Task.sleep(for: .milliseconds(40)) }
  guard let tally = poll.items.first, (tally["counts"] as? [Int]) == [0, 1],
    tally["voters"] == nil, (tally["myVotes"] as? [Int]) == []
  else { throw Problem("incorrect poll snapshot") }
  poll.select(m.forwardTargets(source: group, query: "Общий").first(where: { $0.id == "general" }))
  window.setContentSize(NSSize(width: 750, height: 530))
  await snap("mac-forward-poll")
  m.modal = ""
}

@MainActor private func checkGroupLeave(_ m: Model, snap: (String) async -> Void) async throws {
  guard let first = m.users.first(where: { $0.s("nick") == "lev" }),
    let second = m.users.first(where: { $0.s("nick") == "yana" }),
    !m.canLeaveGroup(m.chat("general"))
  else { throw Problem("leave group fixtures") }
  let id = try await m.api("chat", ["title": "Делимся планами", "ids": [first.id, second.id]]).id
  let window = App.delegate.window!
  let size = window.contentView!.frame.size
  defer {
    window.setContentSize(size)
    m.show("general")
  }
  m.sync()
  for _ in 0..<100 where m.chat(id).isEmpty { try await Task.sleep(for: .milliseconds(40)) }
  let original = m.chat(id)
  guard m.canLeaveGroup(original), original.list("people").count == 3 else {
    throw Problem("cannot leave group")
  }
  m.show(id)
  m.modal = "info"
  await snap("mac-group-leave-action")
  m.modal = "leaveGroup"
  await snap("mac-group-leave")
  window.setContentSize(NSSize(width: 750, height: 530))
  await snap("mac-small-group-leave")
  _ = try await m.api("member", ["room": id, "id": second.id, "role": "admin"])
  m.sync()
  for _ in 0..<100 where m.chat(id).i("rosterVersion") == original.i("rosterVersion") {
    try await Task.sleep(for: .milliseconds(40))
  }
  do {
    try await m.leaveGroup(original, successor: first.id)
    throw Problem("accepted a stale transfer")
  } catch {
    guard error.localizedDescription.contains("Состав группы изменился") else { throw error }
  }
  await snap("mac-leave-roster-changed")
  m.modal = ""
  _ = try await m.api("member", ["room": id, "id": second.id, "role": "member"])
  m.sync()
  for _ in 0..<100
  where m.chat(id).list("people").contains(where: {
    $0.s("uid") == second.id && $0.s("role") == "admin"
  }) { try await Task.sleep(for: .milliseconds(40)) }
  m.modal = "leaveGroup"
  try await m.leaveGroup(m.chat(id), successor: first.id)
  for _ in 0..<100 where !m.chat(id).isEmpty { try await Task.sleep(for: .milliseconds(40)) }
  guard m.chat(id).isEmpty, m.room.isEmpty, m.modal.isEmpty else {
    throw Problem("membership remained after transfer")
  }
}

@MainActor private func checkPortraitCrop(_ m: Model, snap: (String) async -> Void) async throws {
  guard let path = ProcessInfo.processInfo.environment["SAMPLE"],
    let image = portraitSource(URL(fileURLWithPath: path)), image.width > image.height * 3
  else { throw Problem("wide profile fixture") }
  var pose = PortraitPose()
  pose.layout(true)
  pose.background = 1
  func sample(_ pose: PortraitPose, tall: Bool) throws -> String {
    let encoded = try pose.jpeg(image)
    guard let base64 = encoded.split(separator: ",").last,
      let bytes = Data(base64Encoded: String(base64)),
      let jpeg = NSBitmapImageRep(data: bytes), jpeg.pixelsWide == jpeg.pixelsHigh,
      jpeg.pixelsWide >= 256, encoded.utf8.count < 165000
    else { throw Problem("native photo encoding") }
    var maxX = 0.0
    var maxY = 0.0
    for y in stride(from: 0, to: jpeg.pixelsHigh, by: 4) {
      for x in stride(from: 0, to: jpeg.pixelsWide, by: 4) {
        if let color = jpeg.colorAt(x: x, y: y)?.usingColorSpace(.sRGB),
          color.greenComponent - color.redComponent > 0.1
        {
          maxX = max(maxX, abs(Double(x) / Double(jpeg.pixelsWide) - 0.5))
          maxY = max(maxY, abs(Double(y) / Double(jpeg.pixelsHigh) - 0.5))
        }
      }
    }
    guard tall ? (maxX < 0.13 && maxY > 0.38) : (maxX > 0.38 && maxY < 0.13)
    else { throw Problem("native image fit or rotation") }
    return encoded
  }
  let wide = try sample(pose, tall: false)
  pose.rotate()
  let tall = try sample(pose, tall: true)
  pose.layout(false)
  pose.scale(7, image)
  pose.x = 100
  pose.y = -100
  pose.constrain(image)
  guard pose.x <= 1.5 && pose.y > -11 && pose.zoom == 4 else { throw Problem("native crop bounds") }
  let window = App.delegate.window!
  let previous = window.contentView!.frame.size
  defer {
    m.modal = ""
    window.setContentSize(previous)
    m.navigate(0)
    m.show("general")
  }
  m.navigate(3)
  m.panel = "0"
  m.portraitDraft = PortraitDraft(image: image, original: "")
  m.modal = "portrait"
  await snap("mac-portrait")
  window.setContentSize(NSSize(width: 750, height: 530))
  await snap("mac-small-portrait")
  m.modal = ""
  guard m.portraitDraft == nil, m.user(m.me).s("avatar").isEmpty else {
    throw Problem("cancelled photo retained")
  }
  m.portraitDraft = PortraitDraft(image: image, original: "")
  m.modal = "portrait"
  let ack = try await m.api("prefs", ["key": "avatar", "value": wide])
  let version = ack.s("avatarVersion")
  m.sync()
  for _ in 0..<110 where m.user(m.me).s("avatarVersion") != version {
    try await Task.sleep(for: .milliseconds(35))
  }
  guard !version.isEmpty, m.user(m.me).s("avatar") == wide else {
    throw Problem("profile change while cropping")
  }
  do {
    try await m.setAvatar(tall, previous: "")
    throw Problem("stale crop accepted")
  } catch {
    guard error.localizedDescription.contains("другом устройстве") else { throw error }
  }
  await snap("mac-portrait-conflict")
  try await m.setAvatar(tall, previous: version)
  guard m.user(m.me).s("avatar") == tall else {
    throw Problem("native confirmation did not replace photo")
  }
  try await m.setAvatar(tall, previous: version)
  m.modal = ""
  m.editPortrait()
  guard let reopened = m.portraitDraft, reopened.existing, reopened.image.width >= 256,
    reopened.original == m.user(m.me).s("avatarVersion"), !reopened.initial.fit
  else { throw Problem("native portrait cannot be reopened") }
  await snap("mac-existing-portrait")
  m.modal = ""
  guard m.user(m.me).s("avatar") == tall else { throw Problem("viewing photo rewrote it") }
  try await m.setAvatar("", previous: m.user(m.me).s("avatarVersion"))
}

@MainActor private func checkAvatarSync(_ m: Model, snap: (String) async -> Void) async throws {
  let me = m.me
  guard m.state.i("avatarAPI") > 0 else { throw Problem("old helper without photo deltas") }
  let (file, _) = try await m.session.data(for: m.request("/preview-wall-chrome.jpg"))
  let value = "data:image/jpeg;base64," + file.base64EncodedString()
  func expect(_ photo: String) async throws {
    for _ in 0..<120 {
      if m.prefTask == nil && m.user(me).s("avatar") == photo { return }
      try await Task.sleep(for: .milliseconds(35))
    }
    throw Problem("native avatar write or removal")
  }
  try await m.setAvatar(value, previous: m.user(me).s("avatarVersion"))
  try await expect(value)
  let item = m.user(me)
  let version = item.s("avatarVersion")
  guard version.count == 32 else {
    throw Problem("missing avatar version, size " + String(version.count))
  }
  guard let decoded = m.profileImage(item) else { throw Problem("avatar decode") }
  guard m.profileImage(item) === decoded else { throw Problem("native decoded photo cache miss") }
  let saved = AvatarSync(m.users)
  var r = try m.request("/api/v1")
  r.httpMethod = "POST"
  r.setValue("application/json", forHTTPHeaderField: "Content-Type")
  var request: Obj = ["op": "sync", "cursor": m.state.i("cursor")]
  saved.prepare(&request)
  r.httpBody = request.encoded
  let (data, response) = try await m.session.data(for: r)
  var delta = try m.check(data, response)
  guard delta.obj("settings")["avatar"] == nil,
    let own = delta.list("users").first(where: { $0.id == me }),
    own["avatar"] == nil, own.s("avatarVersion") == version
  else { throw Problem("photo sent twice") }
  saved.restore(&delta)
  guard delta.list("users").first(where: { $0.id == me })?.s("avatar") == value else {
    throw Problem("native missing profile image")
  }
  var changed: Obj = [
    "users": [
      ["id": me, "avatarVersion": version + "2"], ["id": "other", "avatarVersion": version],
      ["id": me],
    ], "avatarAPI": 1,
  ]
  saved.restore(&changed)
  guard changed.list("users").allSatisfy({ $0.s("avatar").isEmpty }) else {
    throw Problem("wrong cached photo used")
  }
  m.navigate(3)
  m.panel = "0"
  await snap("mac-photo-profile")
  let gate = DelayedResponse("sync")
  let subsequent = DelayedResponse("sync")
  defer {
    gate.release()
    subsequent.release()
    m.inspectResponse = nil
    m.navigate(0)
    m.show("general")
  }
  m.inspectResponse = { try? await gate.inspect($0) }
  m.sync()
  for _ in 0..<110 where !gate.held { try await Task.sleep(for: .milliseconds(35)) }
  guard gate.held else { throw Problem("missing avatar delta") }
  try await m.setAvatar("", previous: version)
  try await expect("")
  m.inspectResponse = { try? await subsequent.inspect($0) }
  gate.release()
  for _ in 0..<110 where !subsequent.held { try await Task.sleep(for: .milliseconds(35)) }
  guard subsequent.held, m.user(me).s("avatar").isEmpty, m.user(me).s("avatarVersion").isEmpty,
    m.profileImage(m.user(me)) == nil
  else { throw Problem("old sync restored deleted native avatar") }
}

@MainActor private func checkGroupProfile(_ m: Model, id: String, snap: (String) async -> Void) async throws {
  guard m.canEditGroup(m.chat(id)), !m.canEditGroup(m.chat("general")) else {
    throw Problem("group profile permissions")
  }
  let window = App.delegate.window!
  let previous = window.contentView!.frame.size
  defer {
    m.modal = ""
    window.setContentSize(previous)
  }
  let old = m.chat(id)
  var card = GroupCard(old)
  card.title = "Кино по пятницам"
  card.about = "Встречаемся в семь. Фильм выбираем вместе."
  card.tone = "violet"
  card.symbol = "🎬"
  try await m.saveGroupProfile(old, card: card)
  try await m.saveGroupProfile(old, card: card)
  for _ in 0..<100 where GroupCard(m.chat(id)) != card {
    try await Task.sleep(for: .milliseconds(40))
  }
  guard GroupCard(m.chat(id)) == card, m.chat(id).i("groupVersion") == 1 else {
    throw Problem("group profile save")
  }
  m.show(id)
  m.modal = "info"
  await snap("mac-group-profile")
  m.modal = "groupProfile"
  await snap("mac-group-editor")
  window.setContentSize(NSSize(width:750,height:530))
  await snap("mac-small-group-editor")
  do {
    try await m.saveGroupProfile(old, card: GroupCard(old))
    throw Problem("stale group change accepted")
  } catch {
    guard error.localizedDescription.contains("Другой администратор") else { throw error }
  }
  var newer = card
  newer.tone = "amber"
  newer.symbol = ""
  newer.title = "Киноклуб"
  try await m.saveGroupProfile(m.chat(id), card: newer)
  for _ in 0..<100 where GroupCard(m.chat(id)) != newer {
    try await Task.sleep(for: .milliseconds(40))
  }
  guard GroupCard(m.chat(id)) == newer else { throw Problem("group profile conflict") }
  window.setContentSize(previous)
  await snap("mac-group-conflict")
  m.modal = ""
  m.show("general")

}

@MainActor private func checkFolderChanges(_ m: Model, snap: (String) async -> Void) async throws {
  let id = UUID().uuidString
  var value: Obj = ["id": id, "title": "Показ", "ids": ["general"], "color": "#51b4ff", "sort": 1, "hide": false]
  let command: Obj = ["id": id, "action": "save", "value": value]
  try await m.changeFolder(command)
  try await m.changeFolder(command)
  guard m.folders.filter({ $0.id == id }).count == 1 else { throw Problem("duplicate folder") }
  let lastIndex = m.folders.count - 1
  m.shiftFolder(id, by: -1)
  for _ in 0..<80 where m.movingFolder { try await Task.sleep(for:.milliseconds(35)) }
  guard m.folders.firstIndex(where: { $0.id == id }) == lastIndex - 1
  else { throw Problem("native folder reorder") }
  m.navigate(2)
  m.panel = id
  await snap("mac-folder-editor")
  let previous = value
  value["title"] = "Презентация"
  _ = try await m.api("folder", ["id": id, "action": "save", "value": value, "base": previous])
  for _ in 0..<100 where !m.folders.contains(where: { $0.s("title") == "Презентация" }) {
    try await Task.sleep(for:.milliseconds(40))
  }
  guard m.folders.contains(where: { $0.s("title") == "Презентация" })
  else { throw Problem("folder changes not received") }
  await snap("mac-folder-conflict")
  var conflict = false
  do { try await m.changeFolder(["id": id, "action": "remove", "base": previous]) }
  catch { conflict = error.localizedDescription.contains("изменили") }
  guard conflict else { throw Problem("stale native delete") }
  m.folder = id
  try await m.changeFolder(["id": id, "action": "remove", "base": value])
  guard m.folder == "all", !m.folders.contains(where: { $0.id == id })
  else { throw Problem("deleted folder left a hidden chat list") }
  m.panel = ""
}

@MainActor private func checkParallelTransfers(
  _ m: Model, source: URL, snap: (String) async -> Void
) async throws {
  let room = m.room
  let saved = m.me
  let manager = FileManager.default
  let first = m.home.appendingPathComponent(UUID().uuidString + ".png")
  let second = m.home.appendingPathComponent(UUID().uuidString + ".png")
  let gate = DelayedResponse("upload")
  defer {
    m.inspectResponse = nil
    gate.release()
    try? manager.removeItem(at: first)
    try? manager.removeItem(at: second)
  }
  try manager.copyItem(at: source, to: first)
  try manager.copyItem(at: source, to: second)
  // Keep the real successful response. Hold just the first request.
  m.inspectResponse = { try? await gate.inspect($0) }
  m.upload(first, temporaryName: "На согласование.png")
  for _ in 0..<100 where !gate.held { try await Task.sleep(for: .milliseconds(35)) }
  guard gate.held, m.activeUploads[room] != nil else { throw Problem("missing background upload") }
  m.show(saved)
  m.drafts[saved] = "Мой новый черновик"
  m.upload(second, temporaryName: "Для себя.png")
  guard m.activeUploads.count == 2 else { throw Problem("cannot upload from independent rooms") }
  for _ in 0..<100 where !m.history(saved).contains(where: { $0.s("filename") == "Для себя.png" }) {
    try await Task.sleep(for: .milliseconds(40))
  }
  guard !manager.fileExists(atPath: second.path), m.transferHere == nil,
    m.transfers.count == 1, m.transferSummary(room: room)?.key == room,
    !m.pendingMediaWarning.isEmpty,
    m.drafts[saved] == "Мой новый черновик"
  else { throw Problem("background transfer blocked second room") }
  m.navigate(3)
  m.panel = "6"
  await snap("mac-transfer-list")
  gate.release()
  for _ in 0..<100 where !m.history(room).contains(where: { $0.s("filename") == "На согласование.png" }) {
    try await Task.sleep(for: .milliseconds(40))
  }
  let delivered = try await m.api("sync", ["cursor": 0]).list("messages")
  guard delivered.filter({ $0.s("filename") == "На согласование.png" }).map({ $0.s("room") }) == [room],
    delivered.filter({ $0.s("filename") == "Для себя.png" }).map({ $0.s("room") }) == [saved],
    !manager.fileExists(atPath: first.path), m.transfers.isEmpty, m.pendingMediaWarning.isEmpty
  else { throw Problem("misdelivered or repeated background transfer") }
  m.drafts[saved] = ""
  m.show(room)
  let topic = try await m.api("send", ["room":room,"cid":UUID().uuidString,"text":"План на завтра"])
  for _ in 0..<80 where !m.history(room).contains(where: { $0.seq == topic.seq }) {
    try await Task.sleep(for: .milliseconds(40))
  }
  guard let anchor = m.history(room).first(where: { $0.seq == topic.seq })
  else { throw Problem("missing upload test thread") }
  m.openDiscussion(anchor)
  let stopped = DelayedResponse("upload")
  defer { stopped.release() }
  m.inspectResponse = { try? await stopped.inspect($0) }
  try manager.copyItem(at: source, to: first)
  m.upload(first, temporaryName: "Не отправлять.png")
  for _ in 0..<100 where !stopped.held { try await Task.sleep(for: .milliseconds(35)) }
  guard stopped.held else { throw Problem("thread upload not started") }
  m.closeDiscussion()
  _ = try await m.api("delete", ["room":room,"seq":topic.seq])
  for _ in 0..<100 where m.uploading { try await Task.sleep(for: .milliseconds(40)) }
  stopped.release()
  try await Task.sleep(for: .milliseconds(110))
  guard m.transfers.isEmpty, !manager.fileExists(atPath: first.path),
    !m.queue.contains(where: { $0.s("filename") == "Не отправлять.png" })
  else { throw Problem("did not cancel deleted thread upload") }
}

@MainActor private func checkLongText(
  _ m: Model, snap: (String) async -> Void
) async throws {
  let room = m.room, key = m.draftKey
  let gate = DelayedResponse("upload")
  defer {
    m.inspectResponse = nil
    gate.release()
  }
  m.cancelAction()
  guard let original = m.history(room).last(where: { $0.s("text") == "Отправка после ошибки" })
  else { throw Problem("long text missing source") }
  let exact = String(repeating: "🌿е\u{301}👩‍💻", count: 2000)
  guard exact.unicodeScalars.count == messageLimit else { throw Problem("test length") }
  m.drafts[key] = " \u{85}" + exact + " "
  m.send()
  for _ in 0..<120 where !m.history(room).contains(where: { $0.s("text").utf8.elementsEqual(exact.utf8) }) {
    try await Task.sleep(for: .milliseconds(40))
  }
  guard m.history(room).contains(where: { $0.s("text").utf8.elementsEqual(exact.utf8) })
  else { throw Problem("scalar count or trimming mismatch") }
  let source = String(repeating:"  Съёмки на берегу. Переносим на завтра. 🌊\n", count: 295) + "КОНЕЦ   \n"
  m.respond(original, editMode: true)
  m.editText = source
  m.saveEdit()
  guard !m.editor.issue.isEmpty, !m.editingBusy, m.editText == source
  else { throw Problem("oversized edit submitted") }
  m.cancelAction()
  m.drafts[key] = source
  m.send()
  guard m.drafts[key] == source, m.queue.isEmpty else { throw Problem("long draft enqueued by Enter") }
  m.respond(original, quote: "после")
  await snap("mac-long-text")
  for _ in 0..<50 {
    if let field = App.delegate.window?.firstResponder as? NSTextView,
      field.delegate is LongComposer.Coordinator, field.string == source { break }
    try await Task.sleep(for: .milliseconds(50))
  }
  guard let composer = App.delegate.window?.firstResponder as? NSTextView,
    composer.delegate is LongComposer.Coordinator, composer.string == source
  else {
    let typeName = String(describing: type(of: App.delegate.window?.firstResponder ?? NSResponder()))
    throw Problem("long composer focus: " + typeName + " modal=" + m.modal + " search=" + String(m.focusSearch))
  }
  // During the field handoff SwiftUI can clear firstResponder one layout later.
  composer.setSelectedRange(NSRange(location: 2, length: 0))
  m.composerFocus += 1
  for _ in 0..<60 {
    if (composer.delegate as? LongComposer.Coordinator)?.request == m.composerFocus { break }
    try await Task.sleep(for: .milliseconds(10))
  }
  try await Task.sleep(for: .milliseconds(20))
  composer.window?.makeFirstResponder(nil)
  try await Task.sleep(for: .milliseconds(420))
  guard composer.window?.firstResponder === composer, composer.selectedRange().location == 2
  else { throw Problem("focus or cursor lost after field handoff") }
  composer.insertText("🎈", replacementRange: NSRange(location: 2, length: 0))
  guard m.drafts[key]?.hasPrefix("  🎈Съёмки") == true else { throw Problem("long input lost edit") }
  composer.insertText("", replacementRange: NSRange(location: 2, length: 2))
  guard m.drafts[key] == source else { throw Problem("long input replaced a UTF-16 neighbour") }
  m.inspectResponse = { try? await gate.inspect($0) }
  m.sendTextDocument()
  for _ in 0..<100 where !gate.held { try await Task.sleep(for: .milliseconds(40)) }
  guard gate.held else { throw Problem("missing document upload") }
  m.drafts[key] = "Другая версия"
  m.drafts[key] = source
  m.inspectResponse = nil
  gate.release()
  for _ in 0..<120 where !m.history(room).contains(where: { $0.s("filename").hasPrefix("Текст ") }) {
    try await Task.sleep(for: .milliseconds(45))
  }
  guard let sent = m.history(room).last(where: { $0.s("filename").hasPrefix("Текст ") }),
    sent.s("filename").hasSuffix(".txt"), sent.s("text").isEmpty, sent["localText"] == nil,
    sent.i("reply") == original.seq, sent.s("quote") == "после",
    m.drafts[key] == source, m.documentTickets.isEmpty,
    try await m.file(sent, false) == Data(source.utf8)
  else { throw Problem("missing reply or incorrect text document") }
  let huge = String(repeating: "Начало сцены. Вечер. ", count: 7400) + "Финал. 🍒\n"
  guard huge.utf8.count > 256 * 1024 else { throw Problem("fixture too short") }
  m.drafts[key] = huge
  m.respond(["seq": 9999999, "room": room, "text":"Уже удалено"])
  m.sendTextDocument()
  for _ in 0..<150 where !m.queue.contains(where: { !$0.s("error").isEmpty }) {
    try await Task.sleep(for: .milliseconds(40))
  }
  guard let failed = m.pendingHere.first, failed.s("localText") == huge, m.drafts[key] == "",
    m.returnText(failed.s("cid")), m.drafts[key] == huge, m.queue.isEmpty
  else { throw Problem("failed document not recoverable from queue") }
  for _ in 0..<100 where !m.cleanupInFlight.isEmpty { try await Task.sleep(for: .milliseconds(40)) }
  guard m.uploadCancellations.isEmpty, (try? await m.file(failed, false)) == nil
  else { throw Problem("recovered document file still accessible") }
  m.sendTextDocument()
  for _ in 0..<150 where m.uploading || !m.queue.isEmpty {
    try await Task.sleep(for: .milliseconds(40))
  }
  let result = try await m.api("sync", ["cursor": 0])
  guard let doc = result.list("messages").last(where: { $0.i("size") == huge.utf8.count }),
    try await m.file(doc, false) == Data(huge.utf8), m.drafts[key] == ""
  else { throw Problem("large document truncated or duplicated into JSON") }
  DocumentSession.open(doc, model: m)
  guard let reader = DocumentSession.current else { throw Problem("missing document window") }
  defer { reader.close() }
  for _ in 0..<150 where reader.document == nil { try await Task.sleep(for: .milliseconds(40)) }
  guard reader.document?.text == huge, reader.document?.lines == 2 else {
    throw Problem("reader content " + reader.error)
  }
  reader.query = "СЦЕНЫ"
  for _ in 0..<100 where reader.count == 0 { try await Task.sleep(for: .milliseconds(40)) }
  reader.step(-1)
  guard reader.index == 7399, reader.part > 0,
    reader.active == (huge as NSString).range(of: "сцены", options: .backwards)
  else { throw Problem("long document search broken") }
  reader.step(1)
  guard reader.index == 0, reader.part == 0 else { throw Problem("search wrap") }
  m.show(m.me)
  guard DocumentSession.current == nil, reader.content == nil, reader.document == nil
  else { throw Problem("document retained on room change") }
  m.show(room)
}

@MainActor private func checkReader(
  _ m: Model, snap: (String) async -> Void
) async throws {
  let cp = Data([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2])
  let chunk = String(repeating: "a", count: 47999) + "🌿лето" + String(repeating:"\r\n",count:3001)
  guard let doc = PlainDocument(Data(chunk.utf8)), doc.parts[1] == 47999,
    doc.parts.indices.map({(doc.text as NSString).substring(with:doc.range($0,including:nil))}).joined() == chunk,
    doc.range(0, including:doc.matches("a🌿лето").first).length == 48005
  else { throw Problem("reader split line, emoji or search text") }
  let sample = "✦\r\nСцена\r[а+б].\nконец"
  for encoding in [String.Encoding.utf8, .utf16LittleEndian, .utf16BigEndian] {
    let prefix: [UInt8] = encoding == .utf8 ? [239,187,191] :
      (encoding == .utf16BigEndian ? [254,255] : [255,254])
    guard let text = sample.data(using: encoding),
      let document = PlainDocument(Data(prefix) + text), document.lines == 4,
      document.text == sample, document.matches("[А+Б].").count == 1
    else { throw Problem("unicode/BOM/line endings") }
  }
  guard PlainDocument(cp) == nil, PlainDocument(cp, legacy: true)?.text == "Привет",
    PlainDocument(Data([65,0,66])) == nil,
    PlainDocument(Data(repeating:65,count:PlainDocument.limit+1)) == nil,
    PlainDocument(Data(repeating:65,count:12100))?.matches("a").count == 10001,
    !PlainDocument.readable(["filename":"План.txt","size":PlainDocument.limit+1])
  else { throw Problem("reader safety or legacy encoding") }
  let room = m.room
  let filename = "Тихая вода · съёмочный план.md"
  let sampleText = """
    Тихая вода
    Воскресенье, 05:30 · Северная пристань

    Сцена 1. Первые лучи

    В кадре только лодка. Свет идёт сбоку, едва касается борта.
    У воды ждём, пока пройдёт первый паром. Звук пишем отдельно.

    Сцена 2. На берегу

    Вера выходит на мостки. В одной руке — термос, в другой — свёрнутый бумажный кораблик. Она смотрит на противоположный берег, улыбается и машет кому-то за кадром.

    Сцена 3. Общий план

    Отходим к маяку. Снимаем с плеча длинный проход без склеек. Если будет туман, дождёмся просвета в облаках.

    В 08:40 сверяем материал и возвращаем лодку.
    """
  let temporary = m.home.appendingPathComponent(UUID().uuidString + ".md")
  try Data(sampleText.utf8).write(to: temporary)
  defer { try? FileManager.default.removeItem(at: temporary) }
  m.upload(temporary, temporaryName: filename)
  for _ in 0..<140 where !m.history(room).contains(where: { $0.s("filename") == filename }) {
    try await Task.sleep(for: .milliseconds(40))
  }
  guard let item = m.history(room).last(where: { $0.s("filename") == filename })
  else { throw Problem("sample document missing") }
  DocumentSession.open(item, model: m)
  guard let reader = DocumentSession.current else { throw Problem("missing reader") }
  defer { reader.close() }
  for _ in 0..<120 where reader.document == nil { try await Task.sleep(for: .milliseconds(40)) }
  guard reader.document?.text == sampleText else { throw Problem("reader data") }
  reader.query = "Тихая"
  reader.query = "сцена"
  reader.zoom = 19
  for _ in 0..<60 where reader.count != 3 { try await Task.sleep(for: .milliseconds(40)) }
  reader.step(1)
  guard reader.resultTitle == "2 / 3" else { throw Problem("search changed query") }
  await snap("mac-document")
  func body(_ node: NSView) -> NSTextView? {
    if let view = node as? NSTextView, view.string == sampleText { return view }
    for sub in node.subviews { if let found = body(sub) { return found } }
    return nil
  }
  guard let root = reader.content, let text = body(root), text.isSelectable, !text.isEditable,
    text.font?.pointSize == 19, let range = reader.active,
    text.layoutManager?.temporaryAttribute(.backgroundColor, atCharacterIndex:range.location, effectiveRange:nil) != nil
  else { throw Problem("document view or highlight missing") }
  text.setSelectedRange(NSRange(location: 0, length: 5))
  reader.step(-1)
  try await Task.sleep(for: .milliseconds(100))
  guard text.selectedRange() == NSRange(location: 0, length: 5)
  else { throw Problem("search reset selected text") }
  guard let panel = root.window else { throw Problem("reader closed unexpectedly") }
  func key(_ code: UInt16, _ chars: String, _ flags: NSEvent.ModifierFlags = [.command]) throws {
    guard let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags,
      timestamp: ProcessInfo.processInfo.systemUptime, windowNumber:panel.windowNumber,
      context:nil, characters: chars, charactersIgnoringModifiers: chars, isARepeat:false, keyCode:code)
    else { throw Problem("reader key event") }
    panel.sendEvent(event)
  }
  try key(5,"g")
  guard reader.resultTitle == "2 / 3" else { throw Problem("reader Cmd+G") }
  try key(5,"g",[.command, .shift])
  try key(29, "0")
  try key(27, "-")
  guard reader.resultTitle == "1 / 3", reader.zoom == 15 else { throw Problem("reader Cmd+Shift+G or Cmd+-") }
  try key(24, "=")
  try key(3, "f")
  for _ in 0..<30 where (panel.firstResponder as? NSTextView)?.isFieldEditor != true {
    try await Task.sleep(for: .milliseconds(40))
  }
  guard let field = panel.firstResponder as? NSTextView, field.isFieldEditor,
    field.string == reader.query, reader.zoom == 17 else { throw Problem("reader Cmd+F or Cmd++") }
  try key(53,"\u{1b}",[])
  guard DocumentSession.current === reader, reader.query.isEmpty, reader.active == nil
  else { throw Problem("reader Escape did not clear search") }
  _ = try await m.api("delete", ["room":room, "seq":item.seq])
  m.sync()
  for _ in 0..<140 where DocumentSession.current != nil { try await Task.sleep(for: .milliseconds(40)) }
  guard DocumentSession.current == nil, reader.content == nil, reader.document == nil
  else { throw Problem("document retained after deletion") }
}

@MainActor private func checkMessageReading(_ m: Model, snap: (String) async -> Void) async throws {
  let room = m.room
  let key = m.draftKey
  let intro =
    "От причала до маяка\n\nНа этот раз снимаем без музыки. Оставим шум воды, ветер и далёкий стук в мастерской. Нужно, чтобы зритель сам догадался, кто ждёт на том берегу."
  let link = "https://example.invalid/summer"
  let phrase = "утренний свет 🌿"
  let lines = String(
    repeating:
      "\nОтход парома в 05:40. Снимаем с верхней палубы. Маленькую камеру оставляем на причале.\n",
    count: 12)
  let text = intro + lines + "\nЛовим " + phrase + " на воде. @lev, пришлёшь кадры?\n" + link
  let sent = try await m.api("send", ["room": room, "text": text, "cid": UUID().uuidString])
  for _ in 0..<100 where !m.history(room).contains(where: { $0.seq == sent.seq }) {
    try await Task.sleep(for: .milliseconds(40))
  }
  guard let item = m.history(room).last(where: { $0.seq == sent.seq }) else {
    throw Problem("reader missing message")
  }
  let excerpt = MessageExcerpt(item: item, model: m, query: "")
  let searched = MessageExcerpt(item: item, model: m, query: "УТРЕННИЙ")
  guard excerpt.folded, String(excerpt.text.characters).utf16.count < 300,
    searched.folded, searched.search == "утренний",
    String(searched.text.characters).contains(phrase)
  else { throw Problem("incorrect excerpt") }
  let nick = m.user(m.me).s("nick")
  var tagged = item
  tagged["mentions"] = [m.me]
  tagged["text"] = intro + lines + "\n@" + nick + " ты здесь?"
  let tag = MessageExcerpt(item: tagged, model: m, query: "")
  guard !nick.isEmpty, tag.search == "@" + nick,
    tag.text.runs.contains(where: { $0.link?.lastPathComponent == m.me })
  else { throw Problem("buried mention") }
  for sample in [
    String(repeating: "👩‍💻е\u{301}", count: 225), String(repeating: "!\n", count: 5800) + "КОНЕЦ",
  ] {
    var cut = item
    cut["text"] = sample
    let snippet = MessageExcerpt(item: cut, model: m, query: "")
    let preview = String(snippet.text.characters.dropLast())
    guard snippet.folded, preview.count < 240, sample.hasPrefix(preview), !preview.contains("�")
    else { throw Problem("excerpt split grapheme") }
  }
  m.drafts[key] = "Запомнить для следующего кадра"
  await snap("mac-excerpt")
  func find(_ view: NSView, _ string: String) -> NSTextView? {
    if let text = view as? NSTextView, text.string == string { return text }
    for sub in view.subviews { if let hit = find(sub, string) { return hit } }
    return nil
  }
  DocumentSession.openMessage(item, model: m, search: searched.search)
  guard let reader = DocumentSession.current else { throw Problem("no message reader") }
  defer { reader.close() }
  for _ in 0..<90 where reader.count == 0 { try await Task.sleep(for: .milliseconds(40)) }
  guard let view = reader.content, let body = find(view, text),
    reader.active == (text as NSString).range(of: "утренний"), reader.canRespond,
    let store = body.textStorage,
    store.attribute(.link, at: (text as NSString).range(of: link).location, effectiveRange: nil)
      != nil
  else { throw Problem("missing reader or link") }
  body.setSelectedRange(NSRange(location: 0, length: 501))
  guard reader.quoteTooLong else { throw Problem("long selection") }
  reader.respond()
  guard DocumentSession.current === reader else { throw Problem("over-limit selection sent") }
  body.setSelectedRange((text as NSString).range(of: phrase))
  guard reader.selection == phrase else { throw Problem("emoji selection") }
  await snap("mac-reading")
  reader.respond()
  guard DocumentSession.current == nil, m.reply.seq == sent.seq, m.quoteText == phrase,
    m.drafts[key] == "Запомнить для следующего кадра"
  else { throw Problem("quote lost draft") }
  m.send()
  for _ in 0..<140 where !m.history(room).contains(where: { $0.i("reply") == sent.seq }) {
    try await Task.sleep(for: .milliseconds(40))
  }
  guard m.history(room).contains(where: { $0.i("reply") == sent.seq && $0.s("quote") == phrase })
  else { throw Problem("reader quote delivery") }
  DocumentSession.openMessage(item, model: m)
  guard let live = DocumentSession.current else { throw Problem("reopen reader") }
  defer { live.close() }
  try await Task.sleep(for: .milliseconds(220))
  guard let content = live.content, let changed = find(content, text) else {
    throw Problem("reopen body")
  }
  changed.setSelectedRange((text as NSString).range(of: phrase))
  let newer = text.replacingOccurrences(of: "утренний", with: "вечерний")
  _ = try await m.api("edit", ["room": room, "seq": sent.seq, "baseText": text, "text": newer])
  for _ in 0..<120 where live.document?.text != newer || changed.string != newer {
    try await Task.sleep(for: .milliseconds(40))
  }
  guard live.document?.text == newer, changed.string == newer, live.selection.isEmpty
  else { throw Problem("stale same-length edit or selection") }
  _ = try await m.api("delete", ["room": room, "seq": sent.seq])
  for _ in 0..<120 where DocumentSession.current != nil {
    try await Task.sleep(for: .milliseconds(40))
  }
  guard DocumentSession.current == nil else { throw Problem("reader still visible after deletion") }
}

@MainActor private func checkConversationSearch(_ m: Model, snap: (String) async -> Void)
  async throws
{
  let app = App.delegate
  let old = m.room
  let before = m.conversationSearch
  guard let participant = m.users.first(where: { $0.id != m.me }) else {
    throw Problem("search peer")
  }
  let room = try await m.api("chat", ["title": "Летний маршрут", "ids": [participant.id]]).id
  func wait(_ failure: String, _ predicate: () -> Bool) async throws {
    for _ in 0..<140 {
      if predicate() { return }
      try await Task.sleep(for: .milliseconds(35))
    }
    throw Problem("search: " + failure)
  }
  let root = try await m.api(
    "send", ["room": room, "text": "Место встречи", "cid": UUID().uuidString]
  ).seq
  let comment = try await m.api(
    "send",
    [
      "room": room, "thread": root,
      "text": "Встречаемся на причале на рассвете.", "cid": UUID().uuidString,
    ]
  ).seq
  for n in 1...105 {
    _ = try await m.api(
      "send", ["room": room, "thread": root, "text": "Вариант № \(n)", "cid": UUID().uuidString])
  }
  var ids = [Int]()
  for n in 1...104 {
    let row = try await m.api(
      "send", ["room": room, "text": "Причал № \(n) · летнее расписание", "cid": UUID().uuidString])
    ids.append(row.seq)
  }
  m.sync()
  try await wait("room sync") { m.messages.contains(where: { $0.seq == ids.last }) }
  m.show(room)
  defer { m.show(old) }
  m.drafts[room] = "Запомнить время"
  try await wait("binding") { m.conversationSearch != nil && m.conversationSearch !== before }
  guard m.canJump else { throw Problem("QA requires a server with aroundAPI enabled") }
  guard let find = m.conversationSearch, app.handle(3, .command), m.searchThread else {
    throw Problem("search shortcut")
  }
  find.query = "ПРИЧАЛ"
  try await wait("first page") { find.items.count == 100 && find.more }
  guard find.selected == ids.last, app.handle(5, .command), find.selected == ids[102],
    app.handle(5, [.command, .shift]), find.selected == ids.last
  else { throw Problem("search navigation") }
  await snap("mac-conversation-search")
  let size = app.window.contentView!.frame.size
  app.window.setContentSize(NSSize(width: 780, height: 600))
  await snap("mac-narrow-search")
  guard m.visibleResult == ids.last else { throw Problem("narrow search outside visible transcript") }
  app.window.setContentSize(size)
  find.older(m)
  try await wait("second page") { find.items.count == 5 && !find.more && find.page == 2 }
  guard find.items.last?.seq == comment else { throw Problem("old comment skipped") }
  find.focusResult(ids[2])
  m.openMessage(ids[2], source: .search, phrase: find.query)
  try await wait("old page in context") { m.jump?.highlight == ids[2] && m.jump?.later == true }
  guard m.jump?.items.first?.seq == root, m.jump?.items.count == 24,
    m.jump?.items.contains(where: { $0.seq == comment }) == false
  else { throw Problem("window leaked thread or missing roots") }
  await snap("mac-jump-search")
  guard m.visibleResult == ids[2] else { throw Problem("search hit outside visible transcript") }
  m.moveWindow(to: ids[22])
  try await wait("next window") {
    m.jump?.highlight == ids[22] && m.jump?.earlier == true && m.jump?.items.count == 41
  }
  guard app.handle(53, []), m.jump == nil, m.searchThread, find.page == 2, find.selected == ids[2]
  else { throw Problem("search position lost") }
  find.newer(m)
  try await wait("newer page") { find.items.count == 100 && find.page == 1 }
  find.author = participant.id
  try await wait("author") {
    find.request?.author == participant.id && !find.loading && find.items.isEmpty
      && find.failure.isEmpty
  }
  find.author = m.me
  find.kind = "comments"
  try await wait("filter") { find.items.count == 1 && find.selected == comment }
  let gate = DelayedResponse("search")
  m.inspectResponse = { try? await gate.inspect($0) }
  defer {
    m.inspectResponse = nil
    gate.release()
  }
  find.kind = ""
  find.query = "встречи"
  try await wait("slow response") { gate.held }
  find.query = "рассвете"
  try await wait("later response") { find.request?.term == "рассвете" && find.selected == comment }
  gate.release()
  m.inspectResponse = nil
  try await Task.sleep(for: .milliseconds(210))
  guard let hit = find.items.first, hit.seq == comment else { throw Problem("superseded response") }
  let berlin = TimeZone(identifier: "Europe/Berlin")!
  let spring = SearchDay(key: 20260329, zone: berlin).range
  let fall = SearchDay(key: 20261025, zone: berlin).range
  guard spring[1] - spring[0] == 23 * 3600, fall[1] - fall[0] == 25 * 3600,
    SearchDay(key: 20240229, zone: berlin).adding(months: 12).id == 20250228
  else { throw Problem("calendar daylight saving or leap year") }
  let day = ChatClock.shared.stamp(hit).key
  let delayedMonth = DelayedResponse("calendar")
  defer { delayedMonth.release() }
  m.inspectResponse = { try await delayedMonth.inspect($0) }
  m.showCalendar(day)
  guard let picker = m.dateBrowser else { throw Problem("missing calendar") }
  try await wait("calendar request") { delayedMonth.held }
  guard app.handle(116, []) else { throw Problem("previous month key") }
  try await wait("earlier month") { picker.selected?.count == 0 }
  guard app.handle(121, []) else { throw Problem("next month key") }
  picker.select(SearchDay(key: day), in: m)
  try await wait("correct date") { picker.selected?.first == comment }
  delayedMonth.release()
  m.inspectResponse = nil
  guard app.handle(123, []), picker.chosen.id != day, app.handle(124, []),
    picker.chosen.id == day else { throw Problem("arrow keys") }
  try await wait("calendar selection") { picker.selected?.count == 1 }
  let normalSize = app.window.contentView!.frame.size
  app.window.setContentSize(NSSize(width: 750, height: 530))
  await snap("mac-date-small")
  guard picker.error.isEmpty, picker.selected?.first == comment else {
    throw Problem("stale month replaced current result")
  }
  guard app.handle(36, []) else { throw Problem("date apply") }
  try await wait("dated result") {
    find.day == day && find.request?.bounds.count == 2 && find.selected == comment
  }
  await snap("mac-date-result")
  app.window.setContentSize(normalSize)
  m.showCalendar()
  try await wait("reopened filter") { m.dateBrowser?.selected?.first == comment }
  await snap("mac-date-search")
  m.dateBrowser?.apply(m, first: true)
  try await wait("discussion") {
    m.inDiscussion && !m.discussion.loading && m.conversationSearch != nil
      && m.conversationSearch !== find
  }
  try await wait("old thread anchor") { m.jump?.highlight == comment && m.jump?.items.count == 21 }
  guard m.discussion.comments.count == 100, m.discussion.more else {
    throw Problem("window advanced thread cursor")
  }
  await snap("mac-jump-thread")
  guard m.visibleResult == comment else { throw Problem("comment outside visible transcript") }
  guard app.handle(53, []), !m.inDiscussion, m.searchThread else {
    throw Problem("did not return to parent search")
  }
  try await wait("restore parent search and filters") {
    m.conversationSearch?.day == day && m.drafts[room] == "Запомнить время"
      && m.conversationSearch?.query == "рассвете" && m.conversationSearch?.selected == comment
      && m.conversationSearch?.author == m.me && m.conversationSearch?.items.count == 1
  }
  m.showCalendar()
  try await wait("clear date") { m.dateBrowser?.selected?.count == 1 }
  m.dateBrowser?.apply(m, clear: true)
  try await wait("retain filters") {
    m.conversationSearch?.day == 0 && m.conversationSearch?.selected == comment
      && m.conversationSearch?.author == m.me
  }
  m.openMessage(hit.seq, source: .discussion, phrase: "рассвете")
  try await wait("reopen result in discussion") {
    m.inDiscussion && !m.discussion.loading && m.jump?.highlight == comment
      && m.conversationSearch?.query == ""
  }
  m.latestMessages()
  try await wait("latest discussion") { m.jump == nil && m.discussion.anchor == 0 }
  guard let scoped = m.conversationSearch, app.handle(3, .command), m.inDiscussion else {
    throw Problem("thread search shortcut")
  }
  scoped.query = "причал"
  try await wait("scoped results") { scoped.items.count == 1 && scoped.selected == comment }
  await snap("mac-thread-search")
  _ = try await m.api("delete", ["room": room, "seq": comment])
  try await wait("live deletion") {
    scoped.items.isEmpty && !scoped.loading && scoped.failure.isEmpty
  }
  guard app.handle(53, []), m.inDiscussion, !m.searchThread, m.drafts[room] == "Запомнить время"
  else { throw Problem("search dismissal or draft lost") }
  m.closeDiscussion()
  let original = ids[40]
  let posted = try await m.api(
    "send",
    [
      "room": room, "text": "Встречаемся там", "reply": original, "quoteText": "летнее расписание",
      "cid": UUID().uuidString,
    ])
  try await wait("reply") { m.history(room).contains(where: { $0.seq == posted.seq }) }
  guard let reply = m.history(room).first(where: { $0.seq == posted.seq }) else {
    throw Problem("missing reply")
  }
  m.followReply(reply)
  try await wait("reply anchor") {
    m.jump?.highlight == original && m.jump?.phrase == "летнее расписание"
  }
  await snap("mac-jump-quote")
  guard m.visibleResult == original else { throw Problem("quote outside visible transcript") }
  _ = try await m.api(
    "edit", ["room": room, "seq": original, "text": "На этой неделе другое расписание"])
  try await wait("window live edit") {
    m.jump?.items.first(where: { $0.seq == original })?.s("text")
      == "На этой неделе другое расписание"
  }
  _ = try await m.api("delete", ["room": room, "seq": original])
  try await wait("window live deletion") { m.jump?.missing == true }
  m.backFromMessage()
  try await wait("return to quote") { m.discussion.anchor == 0 }
  for (index, target) in [ids[41], ids[59], ids[78], ids[97], ids[4], ids[32]].enumerated() {
    if index == 0 { app.window.setContentSize(NSSize(width: 750, height: 530)) }
    if index == 4 { app.window.setContentSize(size) }
    m.openMessage(target, source: .reply)
    try await wait("load neighbouring messages") { m.jump?.highlight == target }
    // Navigation, a connection banner, and window resizing can each trigger
    // separate layout passes. Require a stable visible result across them.
    try await Task.sleep(for: .milliseconds(300))
    var stable = 0
    for _ in 0..<40 {
      guard m.jump?.highlight == target else { throw Problem("context changed during layout") }
      stable = m.visibleResult == target ? stable + 1 : 0
      if stable >= 5 { break }
      try await Task.sleep(for: .milliseconds(36))
    }
    guard stable >= 5 else {
      let seen = m.visibleResult
      let probes = m.visibilityProbes.allObjects.map {
        "\($0.seq) @ \($0.bounds) clip \(String(describing: $0.enclosingScrollView?.contentView.bounds))"
      }
      await snap("mac-jump-failed")
      throw Problem("context \(target) visibility \(seen) • \(probes)")
    }
    m.backFromMessage()
    try await Task.sleep(for: .milliseconds(28))
  }
  m.followReply(reply)
  try await wait("gone source") { m.jump?.error.contains("удалено") == true }
  m.backFromMessage()
  let pending = DelayedResponse("around")
  defer { pending.release() }
  m.inspectResponse = { try? await pending.inspect($0) }
  m.openMessage(ids[10], source: .chat)
  try await wait("delayed context") { pending.held }
  m.openMessage(ids[50], source: .chat)
  try await wait("new context") { m.jump?.highlight == ids[50] }
  pending.release()
  m.inspectResponse = nil
  try await Task.sleep(for: .milliseconds(200))
  guard m.jump?.highlight == ids[50] else { throw Problem("late reply replaced jump") }
  m.backFromMessage()
  let copy = try await m.api("save", ["room": m.me, "seq": ids[45], "cid": UUID().uuidString])
  try await wait("saved original") { m.history(m.me).contains(where: { $0.seq == copy.seq }) }
  m.navigate(1)
  guard let saved = m.history(m.me).first(where: { $0.seq == copy.seq }) else {
    throw Problem("no saved item")
  }
  m.openSavedSource(saved)
  try await wait("open saved original") { m.room == room && m.jump?.highlight == ids[45] }
  m.backFromMessage()
  guard m.saved, m.jump == nil, m.drafts[room] == "Запомнить время" else {
    throw Problem("return to saved")
  }
  guard m.canSearchAll, app.handle(40, .command) else { throw Problem("sidebar shortcut") }
  try await wait("sidebar appears") { m.globalSearch != nil && m.tab == 0 }
  guard let global = m.globalSearch else { throw Problem("unbound sidebar") }
  defer { m.search = "" }
  let post = try await m.api("send", ["room": room, "thread": root, "text": "Атлас у входа в маяк",
    "cid": UUID().uuidString])
  m.search = "ПРИЧАЛ"
  try await wait("global first page") { global.hits.count == 30 && global.more }
  try await wait("global field focus") {
    m.finding && (app.window?.firstResponder as? NSTextView)?.string == m.search
  }
  guard global.hits.first?.seq == copy.seq, app.handle(125, []), global.selected == copy.seq,
    app.handle(125, []), global.selected == ids.last, app.handle(126, []), global.selected == copy.seq
  else { throw Problem("global arrow keys") }
  await snap("mac-global-search")
  global.submit(m)
  try await wait("saved in sidebar") { m.saved && m.jump?.highlight == copy.seq && m.tab == 0 }
  guard app.handle(53, []), m.room.isEmpty, m.search == "ПРИЧАЛ", global.selected == copy.seq else {
    throw Problem("saved result lost sidebar")
  }
  for n in 2...4 {
    global.turn(m, newer: false)
    try await wait("global page \(n)") { !global.loading && global.page == n && !global.hits.isEmpty }
  }
  guard global.hits.count == 14, !global.more, let oldest = global.hits.last, oldest.seq == ids.first else {
    throw Problem("old results missing")
  }
  global.open(oldest, in: m)
  try await wait("old global result") { m.room == room && m.jump?.highlight == ids.first }
  await snap("mac-global-open")
  guard m.visibleResult == oldest.seq, m.drafts[room] == "Запомнить время", app.handle(53, []),
    m.room.isEmpty, global.page == 4, global.selected == oldest.seq else {
    throw Problem("lost selected global hit")
  }
  global.turn(m, newer: true)
  try await wait("newer global results") { global.page == 3 && !global.loading && global.hits.count == 30 }
  let paused = DelayedResponse("searchAll")
  m.inspectResponse = { try? await paused.inspect($0) }
  defer { m.inspectResponse = nil; paused.release() }
  m.search = "расписание"
  try await wait("delayed global response") { paused.held }
  global.scope = .messages
  global.kind = "comments"
  m.search = "атлас у входа"
  try await wait("old global result ignored") { global.hits.count == 1 && global.hits[0].seq == post.seq }
  paused.release()
  m.inspectResponse = nil
  try await Task.sleep(for: .milliseconds(200))
  guard let commentHit = global.hits.first, commentHit.seq == post.seq else {
    throw Problem("late global results overwrote hits")
  }
  global.open(commentHit, in: m)
  try await wait("sidebar to thread") { m.inDiscussion && !m.discussion.loading && m.jump?.highlight == post.seq }
  await snap("mac-global-thread")
  guard app.handle(53, []), m.room.isEmpty, global.kind == "comments", global.selected == post.seq
  else { throw Problem("global thread lost filters") }
  _ = try await m.api("delete", ["room": room, "seq": post.seq])
  try await wait("remove global match") { global.hits.isEmpty && global.failure.isEmpty }
  m.search = ""
  try await wait("reset global filters") { global.scope == .all && global.kind.isEmpty }
}

@MainActor private func checkIncomingScroll(_ m: Model, log: (String) -> Void) async throws {
  let focus = m.testWindowActive, old = m.room
  m.testWindowActive = false
  defer { m.show(old); m.testWindowActive = focus }
  func wait(_ step: String, _ done: () -> Bool) async throws {
    for _ in 0..<200 {
      if done() { return }
      try await Task.sleep(for: .milliseconds(40))
    }
    throw Problem("scroll position " + step)
  }
  func room() -> String { m.rooms.first { $0.s("title") == "По дороге к морю" }?.id ?? "" }
  log("PREPARE incoming 0")
  try await wait("initial") { !room().isEmpty && m.history(room()).count == 24 }
  m.show(room())
  func lastVisible() -> Bool { m.visibleMain.contains(m.timeline.last?.seq ?? 0) }
  try await wait("first layout") { lastVisible() }
  // Allow the initial scroll-to-end pass and entry transition to finish.
  try await Task.sleep(for: .milliseconds(650))
  guard let scroll = m.visibilityProbes.allObjects.first(where: {
    $0.session == m.discussion.session && $0.main && $0.onScreen
  })?.enclosingScrollView else { throw Problem("missing scroll view") }
  let clip = scroll.contentView
  clip.scroll(to: NSPoint(x: 0, y: 260))
  scroll.reflectScrolledClipView(clip)
  try await Task.sleep(for: .milliseconds(360))
  let initial = m.visibleMain
  guard !initial.isEmpty, !lastVisible() else { throw Problem("short fixture") }
  log("PREPARE incoming 1")
  try await wait("arrival") { m.timeline.count == 26 }
  try await Task.sleep(for: .milliseconds(390))
  guard m.visibleMain == initial, !lastVisible() else { throw Problem("incoming reset scroll") }
  clip.scroll(to: NSPoint(x: 0, y: clip.documentRect.maxY - clip.bounds.height))
  scroll.reflectScrolledClipView(clip)
  try await wait("back to end") { lastVisible() }
  try await Task.sleep(for: .milliseconds(350))
  log("PREPARE incoming 2")
  try await wait("follow end") { m.timeline.count == 27 && lastVisible() }
}

@MainActor private func checkUnreadThreads(_ m: Model, snap: (String) async -> Void)
  async throws
{
  let app = App.delegate
  let old = m.room
  defer { m.show(old) }
  func wait(_ name: String, _ predicate: () -> Bool) async throws {
    for _ in 0..<400 {
      if predicate() { return }
      try await Task.sleep(for: .milliseconds(40))
    }
    await snap("mac-pending-failed")
    let flags = "target \(m.jump?.highlight ?? 0) rows \(m.visibleRows) main \(m.visibleMain.count) active \(NSApp.isActive) key \(app.window?.isKeyWindow == true) online \(m.connected)"
      + " search \(m.conversationSearch?.request != nil) seen \(m.readThrough) last \(m.timeline.last?.seq ?? 0)"
    throw Problem(
      "pending " + name + " • unread " + String(m.current.i("unread"))
        + " visible " + String(m.visibleResult) + " • " + String(m.pendingThreads.count) + " " + flags)
  }
  func theater() -> String { m.rooms.first { $0.s("title") == "Вечер кино" }?.id ?? "" }
  let socket = m.socket
  let baseline = m.confirmedPings
  let heartbeat = Task { @MainActor in
    for _ in 0..<18 {
      guard !Task.isCancelled else { return }
      m.tick()
      m.tick()
      try? await Task.sleep(for: .milliseconds(140))
    }
  }
  defer { heartbeat.cancel() }
  try await wait("WebKit fixture") {
    m.history(theater()).last?.s("text") == "Двери открыты" && m.confirmedPings >= baseline + 3
  }
  guard m.connected, socket != nil, socket === m.socket else { throw Problem("reconnect during burst") }
  // Use the same 60-entry window as a fresh launch. Earlier incremental
  // snapshots can otherwise leave the first parent in memory by chance.
  m.apply(try await m.api("sync"))
  let room = theater()
  let last = m.history(room).last!.seq
  m.testWindowActive = false
  defer { m.testWindowActive = nil }
  guard let lobby = m.rooms.first(where: { $0.s("title") == "У кассы" }) else {
    throw Problem("missing lobby")
  }
  m.show(lobby.id)
  try await Task.sleep(for: .milliseconds(350))
  guard m.current.i("unreadMain") == 3, m.current.i("seen") == 0 else {
    throw Problem("inactive window read visible main rows")
  }
  m.testWindowActive = true
  try await wait("all three main rows visible") {
    m.current.i("seen") == lobby.i("lastUnread") && m.current.i("unread") == 0
  }
  guard let plans = m.rooms.first(where: { $0.s("title") == "Планы на выходные" }) else {
    throw Problem("missing weekend plans")
  }
  let first = plans.i("firstUnread"), tagged = plans.i("firstMention")
  m.show(plans.id)
  m.drafts[plans.id] = "Возьму билеты"
  m.testWindowActive = true
  await snap("mac-first-summary")
  guard m.pendingMain, first > 0, tagged == first + 2,
    m.current.i("unreadMain") == 129, m.current.i("seen") == 0
  else { throw Problem("unseen main history was marked on entry") }
  m.openFirstMain(mention: false)
  try await wait("first main post") {
    m.visibleResult == first && m.current.i("seen") == first && m.current.i("unreadMain") == 128
  }
  guard app.handle(53, []), m.jump == nil, m.drafts[plans.id] == "Возьму билеты"
  else { throw Problem("main draft after first unread") }
  m.openFirstMain(mention: true)
  try await wait("first main tag") {
    m.visibleResult == tagged && m.current.i("seen") == tagged && m.current.i("mentionsMain") == 0
      && m.current.i("unreadMain") == 126
  }
  await snap("mac-first-mention")
  m.latestMessages()
  try await wait("explicit main receipt") {
    !m.pendingMain && m.current.i("seen") == plans.i("lastUnread") && m.current.i("unread") == 0
  }
  m.testWindowActive = false
  m.show(room)
  try await Task.sleep(for: .milliseconds(350))
  guard m.current.i("unread") == 109, m.current.i("seen") == 0 else {
    throw Problem("background window advanced read position")
  }
  m.testWindowActive = true
  try await Task.sleep(for: .milliseconds(440))
  guard m.current.i("unread") == 109,
    !m.timeline.contains(where: { $0.seq == m.current.i("firstUnread") })
  else { throw Problem("main read crossed an unloaded root") }
  m.markTimelineRead()
  try await wait("main read") {
    m.splitReads && m.current.i("seen") == last && m.current.i("unread") == 106
      && m.pendingThreads.count == 2 && m.current.i("mentions") == 1
  }
  m.drafts[room] = "Захватить попкорн"
  await snap("mac-pending-summary")
  var attempts = 0
  m.inspectRead = { seq in
    guard seq == last - 105 else { throw Problem("incorrect read") }
    attempts += 1
    if attempts == 1 { throw URLError(.networkConnectionLost) }
  }
  defer { m.inspectRead = nil }
  m.testWindowActive = false
  m.openPending(mention: true)
  try await wait("background mention") { m.inDiscussion && m.visibleResult == last - 105 }
  guard attempts == 0, m.current.i("unread") == 106, m.current.i("mentions") == 1 else {
    throw Problem("inactive window advanced mention")
  }
  m.testWindowActive = true
  try await wait("old mention") {
    m.inDiscussion && !m.discussion.loading && m.jump?.highlight == last - 105
      && m.visibleResult == last - 105 && m.current.i("mentions") == 0
      && m.current.i("unread") == 105
  }
  guard attempts == 2 else { throw Problem("pending interrupted read receipt") }
  m.inspectRead = nil
  await snap("mac-pending-mention")
  guard app.handle(53, []), !m.inDiscussion, m.jump == nil,
    m.drafts[room] == "Захватить попкорн", m.pendingThreads.count == 2
  else { throw Problem("pending return to chat") }
  m.openPending(mention: false)
  try await wait("second thread") {
    m.inDiscussion && !m.discussion.loading && m.current.i("unread") == 104
      && m.pendingThreads.count == 1 && m.visibleResult == last - 106
  }
  m.backFromMessage()
  m.openPending(mention: false)
  try await wait("resume thread") {
    m.inDiscussion && !m.discussion.loading && m.current.i("unread") == 103
      && m.visibleResult == last - 104
  }
  let tail = m.timeline.last!.seq
  var live = 0
  m.inspectRead = { seq in
    guard seq == tail else { throw Problem("unexpected live read target") }
    live += 1
    if live == 1 || live == 2 { throw URLError(.networkConnectionLost) }
  }
  m.latestMessages()
  try await wait("first attempt at visible tail") { live == 1 }
  m.testWindowActive = false
  try await Task.sleep(for: .milliseconds(630))
  guard live == 1, m.current.i("unread") == 103 else {
    throw Problem("inactive retry marked the discussion")
  }
  m.testWindowActive = true
  try await wait("latest") {
    m.current.i("unread") == 0 && m.pendingThreads.isEmpty && m.current.i("seen") == last
  }
  guard live == 3, m.readThrough == tail else { throw Problem("live receipt retry") }
  m.inspectRead = nil
  m.closeDiscussion()
}

@MainActor private func checkTransfers(
  _ m: Model, snap: (String) async -> Void
) async throws {
  let from = m.room
  guard let source = ProcessInfo.processInfo.environment["SAMPLE"],
    let entry = m.history(from).last(where: { $0.s("text") == "Отправка после ошибки" })
  else { throw Problem("missing transfer source") }
  let temporary = m.home.appendingPathComponent(UUID().uuidString + ".png")
  let manager = FileManager.default
  try manager.copyItem(at: URL(fileURLWithPath: source), to: temporary)
  defer {
    m.inspectResponse = nil
    try? manager.removeItem(at: temporary)
    m.cancelVoice()
  }
  m.respond(entry, quote: "после")
  func serverFiles() throws -> Set<String> {
    Set(try manager.contentsOfDirectory(atPath: m.storage.appendingPathComponent("files").path))
  }
  let before = try serverFiles()
  m.inspectResponse = { op in if op == "upload" { throw URLError(.networkConnectionLost) } }
  m.upload(temporary, temporaryName: "План.png")
  for _ in 0..<100 where m.uploading { try await Task.sleep(for: .milliseconds(40)) }
  guard let failed = m.transferHere, !failed.issue.isEmpty,
    failed.room == from, failed.context.i("reply") == entry.seq,
    manager.fileExists(atPath: temporary.path) else { throw Problem("failed upload was lost") }
  await snap("mac-transfer-failed")
  m.inspectResponse = nil
  m.show(m.me)
  m.retryUpload()
  guard !m.uploading, m.transferHere == nil, m.failedUploads.count == 1
  else { throw Problem("retry leaked into another chat") }
  m.show(from)
  m.drafts[m.draftKey] = "Не отправлять как подпись"
  m.retryUpload()
  for _ in 0..<120 where !m.history(from).contains(where: { $0.s("filename") == "План.png" }) {
    try await Task.sleep(for: .milliseconds(40))
  }
  let results = try await m.api("sync", ["cursor":0])
  let sent = results.list("messages").filter { $0.s("filename") == "План.png" }
  guard sent.count == 1, sent[0].s("room") == from, sent[0].i("reply") == entry.seq,
    sent[0].s("quote") == "после", sent[0].s("text").isEmpty, !m.uploading,
    m.failedUploads.isEmpty, !manager.fileExists(atPath: temporary.path),
    m.drafts[m.draftKey] == "Не отправлять как подпись"
  else { throw Problem("wrong destination, reply, draft or cleanup after retry") }
  let deliveredFiles = try serverFiles()
  guard deliveredFiles.subtracting(before) == [sent[0].s("file")]
  else { throw Problem("server retained an extra copy after retry") }
  m.drafts[m.draftKey] = ""
  let gate = DelayedResponse("upload")
  m.inspectResponse = { try await gate.inspect($0) }
  defer { gate.release() }
  try manager.copyItem(at: URL(fileURLWithPath: source), to: temporary)
  m.upload(temporary, temporaryName: "Отмена.png")
  for _ in 0..<100 where !gate.held { try await Task.sleep(for: .milliseconds(40)) }
  guard gate.held else { throw Problem("missing delayed upload") }
  guard let ticket = m.transferHere?.ticket, try serverFiles().subtracting(deliveredFiles).count == 1
  else { throw Problem("server did not receive delayed upload") }
  m.inspectResponse = { op in if op == "cancelUpload" { throw URLError(.networkConnectionLost) } }
  m.dismissTransfer()
  gate.release()
  for _ in 0..<100 where !m.cleanupInFlight.isEmpty { try await Task.sleep(for: .milliseconds(40)) }
  let pending = try Data(contentsOf: m.cache).json
  guard (pending["uploadCancellations"] as? [String]) == [ticket],
    m.uploadCancellations == [ticket], try serverFiles() == deliveredFiles
  else { throw Problem("missing cancellation receipt after connection loss") }
  m.inspectResponse = nil
  m.navigate(3)
  m.panel = "6"
  await snap("mac-upload-cleanup")
  m.resumeCleanup()
  for _ in 0..<100 where !m.cleanupInFlight.isEmpty { try await Task.sleep(for: .milliseconds(40)) }
  guard m.transferHere == nil, !m.uploading, !manager.fileExists(atPath: temporary.path),
    m.uploadCancellations.isEmpty, try serverFiles() == deliveredFiles,
    !m.queue.contains(where: { $0.s("filename") == "Отмена.png" })
  else { throw Problem("cancelled file was retried or retained") }
  m.openChat(from)
  try await checkParallelTransfers(m, source: URL(fileURLWithPath: source), snap: snap)
  let permission = DelayedResponse("permission")
  defer { permission.release() }
  let late = VoiceCapture(model: m)
  m.recording = late
  late.request {
    try? await permission.inspect("permission")
    return false
  }
  for _ in 0..<80 where !permission.held { try await Task.sleep(for: .milliseconds(35)) }
  guard permission.held else { throw Problem("missing permission request") }
  m.show(m.me)
  permission.release()
  try await Task.sleep(for: .milliseconds(150))
  guard m.recording == nil, late.phase == .permission
  else { throw Problem("stale mic prompt changed new composer") }
  m.show(from)
  let discarded = VoiceCapture(model: m)
  m.recording = discarded
  try makeAudioFixture(discarded.url)
  discarded.preparePreview()
  guard discarded.phase == .preview else { throw Problem("no voice preview") }
  m.cancelVoice()
  guard !manager.fileExists(atPath: discarded.url.path)
  else { throw Problem("cancelled recording left in temporary storage") }
  let voice = VoiceCapture(model: m)
  m.recording = voice
  try makeAudioFixture(voice.url)
  voice.preparePreview()
  guard voice.phase == .preview, voice.seconds >= 1.9 else { throw Problem("bad voice duration") }
  voice.listen()
  for _ in 0..<30 where voice.seconds < 0.1 || voice.seconds >= 1.9 {
    try await Task.sleep(for: .milliseconds(50))
  }
  guard m.recording === voice, voice.playing, voice.seconds >= 0.1, voice.seconds < 1.9 else {
    throw Problem("voice preview · current \(m.recording === voice) · playing \(voice.playing) · time \(voice.seconds)")
  }
  voice.listen()
  voice.seek(1)
  guard abs(voice.position - 1) < 0.1, !voice.playing else { throw Problem("voice preview seek") }
  await snap("mac-recording-preview")
  voice.send()
  for _ in 0..<100 where !m.history(from).contains(where: { $0.s("filename") == "Голосовое.m4a" }) {
    try await Task.sleep(for: .milliseconds(50))
  }
  let files = try await m.api("sync", ["cursor":0])
  let clips = files.list("messages").filter { $0.s("filename") == "Голосовое.m4a" && $0.s("uid") == m.me }
  guard clips.count == 1, clips[0].s("mime") == "audio/mp4", clips[0].s("room") == from,
    !files.list("messages").contains(where: { $0.s("filename") == "Отмена.png" }),
    !manager.fileExists(atPath: voice.url.path), m.recording == nil
  else { throw Problem("voice send or cleanup failed") }
}


@MainActor private func checkMessageAlerts(
  _ m: Model, log: (String) -> Void, snap: (String) async -> Void
) async throws {
  guard let person = m.users.first(where: { $0.s("nick") == "lev" }) else {
    throw Problem("missing alert sender")
  }
  let old = m.room
  let original = m.prefs.b("notify")
  let current = m.testWindowActive
  defer {
    m.inspectAlert = nil
    m.testWindowActive = current
    m.show(old)
  }
  let room = try await m.api("chat", ["title": "Кино под открытым небом", "ids": [person.id]]).id
  func wait(_ step: String, _ predicate: () -> Bool) async throws {
    for _ in 0..<200 {
      if predicate() { return }
      try await Task.sleep(for: .milliseconds(45))
    }
    throw Problem("alert " + step)
  }
  var captured = [MessageAlert]()
  m.inspectAlert = { if $0.room == room { captured.append($0) } }
  m.testWindowActive = false
  _ = try await m.api("prefs", ["key": "notify", "value": true])
  _ = try await m.api("alerts", ["room": room, "mode": "important"])
  let root = try await m.api(
    "send", ["room": room, "text": "Берём проектор", "cid": UUID().uuidString]
  ).seq
  try await wait("delivery settings") {
    m.prefs.b("notify") && m.chat(room).s("alerts") == "important"
      && m.history(room).last?.seq == root
  }
  m.drafts[room] = "Не забыть удлинитель"
  log("PREPARE important notifications")
  try await wait("post from mobile") { m.history(room).last?.s("text") == "Принесу плед" }
  guard captured.count == 1, let note = captured.first, note.thread == root,
    let post = m.messages.first(where: { $0.seq == note.seq }), post.s("text").contains("@vera"),
    note.kind == .mention, !note.body.contains("проектор")
  else { throw Problem("important, silent or private alerts " + String(captured.count)) }
  var previous = note.payload
  previous["device"] = "retired device"
  guard let stale = MessageAlert(payload: previous), !m.openAlert(stale), m.room == old else {
    throw Problem("stale notification changed room")
  }
  m.testWindowActive = true
  guard let restored = MessageAlert(payload: note.payload.encoded.json)
  else { throw Problem("native alert payload") }
  // Click through the same entry point as the notification delegate while
  // reconnecting. The destination must survive but not open before sync.
  m.socket?.cancel(with: .goingAway, reason: nil)
  try await wait("connection lost") { !m.connected }
  m.followAlert(restored)
  guard m.waitingAlert?.seq == note.seq, m.room == old else { throw Problem("lost alert during reconnect") }
  m.connect()
  try await wait("open in thread") {
    m.inDiscussion && m.visibleResult == note.seq && m.current.i("mentions") == 0
  }
  await snap("mac-alert-target")
  m.backFromMessage()
  guard m.room == room, !m.inDiscussion, m.drafts[room] == "Не забыть удлинитель" else {
    throw Problem("alert draft or return")
  }
  m.modal = "info"
  await snap("mac-alert-settings")
  m.modal = ""
  m.setAlertMode(.off, room: room)
  try await wait("mute") { m.current.s("alerts") == "off" }
  log("PREPARE muted notifications")
  try await wait("muted comment") {
    m.messages.last(where: { $0.s("room") == room })?.s("text") == "@vera, бегу"
  }
  guard captured.count == 1, m.notified[room] == nil, !m.openAlert(note) else {
    throw Problem("muted alert")
  }
  _ = try await m.api("prefs", ["key": "notify", "value": original])
  try await wait("restore") { m.prefs.b("notify") == original }
  m.drafts[room] = nil
}

@MainActor private func checkScheduled(
  _ m: Model, snap: (String) async -> Void, log: (String) -> Void
) async throws {
  let room = "general"
  let window = App.delegate.window!
  let size = window.contentView!.frame.size
  let oldDraft = m.drafts[room]
  let gate = DelayedResponse("schedule")
  defer {
    gate.release()
    m.inspectResponse = nil
    m.modal = ""
    m.drafts[room] = oldDraft
    m.navigate(3)
    m.panel = "5"
    m.notice = ""
    window.setContentSize(size)
  }
  func wait(_ name: String, _ condition: () -> Bool) async throws {
    for _ in 0..<190 {
      if condition() { return }
      try await Task.sleep(for: .milliseconds(60))
    }
    throw Problem("schedule " + name + " / " + m.status + " / " + (m.scheduling?.issue ?? m.notice))
  }
  func queue(_ count: Int = 1) async throws -> ScheduleSession {
    m.showScheduled(list: true)
    guard let session = m.scheduling else { throw Problem("missing schedule list") }
    try await wait("list") { session.items?.count == count }
    return session
  }
  func rows() async throws -> [Obj] {
    try await m.api("schedule", ["mode": "list", "room": room]).list("items")
  }
  let app = App.delegate
  m.show(m.me)
  m.showScheduled()
  guard m.modal.isEmpty else { throw Problem("scheduler in saved") }
  m.show(room)
  let source = "Берём пледы на пристань?"
  m.drafts[room] = source
  m.writing = true
  guard app.handle(36, [.command, .shift]), m.modal.isEmpty else {
    throw Problem("silent shortcut")
  }
  try await wait("silent post") {
    m.history(room).contains { $0.s("text") == source && $0.b("silent") }
  }
  guard let root = m.history(room).last(where: { $0.s("text") == source }) else {
    throw Problem("missing source")
  }
  let message = "Термос у меня, принесу к девяти."
  m.drafts[room] = message
  guard app.handle(36, [.command, .option]), let create = m.scheduling, create.text == message,
    create.creating
  else { throw Problem("schedule shortcut") }
  create.text = "  "
  guard !create.canSave(m) else { throw Problem("schedule whitespace") }
  create.text = String(repeating: "🌿", count: 12001)
  guard !create.canSave(m) else { throw Problem("schedule length") }
  create.text = message
  create.when = m.scheduleNow.addingTimeInterval(-30)
  guard !create.canSave(m) else { throw Problem("schedule past") }
  create.when = m.scheduleNow.addingTimeInterval(370 * 86400)
  guard !create.canSave(m) else { throw Problem("schedule year") }
  create.when = SendTime.preset(0, after: m.scheduleNow)
  create.silent = true
  guard Calendar.current.component(.hour, from: create.when) == 9, create.canSave(m) else {
    throw Problem("schedule tomorrow")
  }
  await snap("mac-scheduled-editor")
  window.setContentSize(NSSize(width: 750, height: 530))
  await snap("mac-scheduled-small")
  var lost = 0
  m.inspectResponse = { op in
    if op == "schedule" && lost < 2 {
      lost += 1
      throw URLError(.networkConnectionLost)
    }
  }
  await create.save(m)
  m.inspectResponse = nil
  guard create.retry?.s("cid") == create.id.uuidString, lost == 2, m.drafts[room] == message else {
    throw Problem("schedule loss")
  }
  await snap("mac-scheduled-retry")
  await create.repeatRequest(m)
  try await wait("create") { m.modal.isEmpty && m.current.obj("scheduled").i("count") == 1 }
  guard m.drafts[room] == "", !m.history(room).contains(where: { $0.s("text") == message }),
    try await rows().count == 1
  else { throw Problem("pending schedule exposure") }
  let unseen = m.chat(room).i("unread")
  m.navigate(1)
  let other = m.draftKey
  let saved = m.drafts[other]
  m.drafts[other] = "Проверить билеты"
  m.showAgenda()
  guard m.modal == "agenda", m.scheduledRooms.map(\.id) == [room] else {
    throw Problem("schedule overview")
  }
  await snap("mac-schedule-overview")
  let priorList = DelayedResponse("schedule")
  defer { priorList.release() }
  m.inspectResponse = { try await priorList.inspect($0) }
  m.manageScheduled(room)
  try await wait("first list in flight") { priorList.held }
  guard let prior = m.scheduling else { throw Problem("missing prior session") }
  m.modal = "agenda"
  m.manageScheduled(room)
  guard let popup = m.scheduling, popup.overview, popup.room == room, popup !== prior else {
    throw Problem("schedule overview target")
  }
  try await wait("cross-room list") { popup.items?.count == 1 }
  priorList.release()
  m.inspectResponse = nil
  await snap("mac-schedule-overview-room")
  guard m.draftKey == other, m.drafts[other] == "Проверить билеты",
    m.chat(room).i("unread") == unseen, popup.listError.isEmpty,
    popup.items?.first?.text == message, prior.items == nil
  else { throw Problem("overview changed chat, draft or current list") }
  m.drafts[other] = saved
  m.modal = "agenda"
  guard m.scheduling == nil else { throw Problem("left overview list request in flight") }
  m.modal = ""
  m.show(room)
  log("PASS native overview keeps active room, read state and draft")
  let view = try await queue()
  guard let original = view.items?.first, original.silent, original.text == message else {
    throw Problem("schedule contents")
  }
  await snap("mac-scheduled-list")
  view.open(original, at: m.scheduleNow)
  view.text = "Черновик с Mac"
  log("PREPARE linked schedule")
  try await wait("linked edit") { view.stale }
  guard let fresh = view.newest, fresh.text == "К десяти принесу термос",
    fresh.when != original.when, view.text == "Черновик с Mac", !view.canSave(m)
  else { throw Problem("schedule conflict") }
  await snap("mac-scheduled-conflict")
  view.open(fresh, at: m.scheduleNow)
  view.text = "Сбор в десять у лодок"
  view.when = SendTime.preset(60, after: m.scheduleNow)
  await view.save(m)
  try await wait("revision") { view.items?.first?.text == "Сбор в десять у лодок" }
  guard let edited = view.items?.first else { throw Problem("edited post") }
  view.review = ScheduleSession.Review(row: edited, cancel: false)
  await snap("mac-scheduled-confirm")
  await view.accept(m)
  try await wait("send now") {
    m.history(room).filter { $0.s("text") == edited.text }.count == 1 && view.items?.isEmpty == true
  }
  guard m.history(room).last(where: { $0.s("text") == edited.text })?.b("silent") == true else {
    throw Problem("schedule silent")
  }
  m.modal = ""
  m.drafts[room] = "Черновик в общем"
  m.openDiscussion(root)
  m.respond(root, quote: "пледы")
  m.drafts[m.draftKey] = "У меня есть два"
  m.showScheduled()
  guard let reply = m.scheduling, reply.parent == root.seq, reply.quote == "«пледы»" else {
    throw Problem("missing thread quotation")
  }
  await snap("mac-scheduled-comment")
  await reply.save(m)
  try await wait("comment") { m.modal.isEmpty && m.current.obj("scheduled").i("count") == 1 }
  guard m.drafts[m.draftKey] == "", m.reply.isEmpty, m.quoteText.isEmpty,
    m.drafts[room] == "Черновик в общем"
  else { throw Problem("thread draft") }
  m.closeDiscussion()
  let pending = try await queue()
  guard pending.items?.first?.quote == "пледы", pending.items?.first?.thread == root.seq else {
    throw Problem("quoted item lost")
  }
  _ = try await m.api("delete", ["room": room, "seq": root.seq])
  try await wait("source removed") { pending.items?.first?.reason == "source" }
  guard let paused = pending.items?.first else { throw Problem("no paused item") }
  pending.open(paused, at: m.scheduleNow)
  guard !pending.canSave(m) else { throw Problem("undisclosed detach") }
  await snap("mac-scheduled-paused")
  pending.detach = true
  await pending.save(m)
  try await wait("detached") {
    pending.items?.first?.paused == false && pending.items?.first?.thread == 0
  }
  guard let moved = pending.items?.first, moved.reply == 0, moved.quote.isEmpty else {
    throw Problem("orphan quote")
  }
  pending.review = ScheduleSession.Review(row: moved, cancel: true)
  await pending.accept(m)
  try await wait("cancel") { pending.items?.isEmpty == true && m.current["scheduled"] == nil }
  m.modal = ""
  window.setContentSize(size)
  m.drafts[room] = "Первый черновик"
  m.showScheduled()
  guard let slow = m.scheduling else { throw Problem("schedule late form") }
  m.inspectResponse = { try await gate.inspect($0) }
  let saving = Task { await slow.save(m) }
  try await wait("late response") { gate.held }
  m.modal = ""
  m.drafts[room] = "Второй черновик"
  m.drafts[room] = "Первый черновик"
  gate.release()
  await saving.value
  m.inspectResponse = nil
  let stored = try await rows()
  guard m.drafts[room] == "Первый черновик", stored.count == 1,
    stored.first?.s("cid") == slow.id.uuidString
  else { throw Problem("draft version") }
  _ = try await m.api(
    "schedule",
    ["room": room, "cid": stored[0].s("cid"), "version": stored[0].s("version"), "mode": "cancel"])
  try await wait("final receipt") { m.current["scheduled"] == nil }
  log(
    "PASS Mac schedule shortcut, silence, dates, replay, linked edit, conflict, comment, pause, cancel and delayed receipt"
  )
}

@MainActor private func checkInvitation(
  _ m: Model, snap: (String) async -> Void, dest: URL, log: (String) -> Void
) async throws {
  let window = App.delegate.window!
  let previous = window.contentView!.frame.size
  let address = m.base
  func decode(_ name: String, suffix: String = "/") async throws {
    await snap(name)
    let code = try InvitationImage.decode(dest.appendingPathComponent(name + ".png"))
    guard code == address + suffix, let target = JoinAddress(code, fromCode: true),
      target.base == address, target.existing == suffix.hasPrefix("/#link"),
      target.suggestedNick == (suffix.hasPrefix("/#link/") ? m.user(m.me).s("nick") : "")
    else { throw Problem("invite QR " + name) }
  }
  defer {
    m.modal = ""
    window.setContentSize(previous)
  }
  m.navigate(0)
  m.modal = "invite"
  try await decode("mac-qr")
  m.disconnect()
  m.status = "Нет связи"
  window.setContentSize(NSSize(width: 750, height: 530))
  guard await m.confirmInvitation(address), !(await m.confirmInvitation(address + "/stale")) else {
    throw Problem("independent invitation check")
  }
  try await decode("mac-qr-reconnecting")
  guard !m.connected, m.retryAt == nil, m.base == address else {
    throw Problem("invitation changed session")
  }
  m.connect()
  for _ in 0..<100 where !m.connected { try await Task.sleep(for: .milliseconds(40)) }
  guard m.connected, m.base == address else { throw Problem("connection after invite") }
  try await decode("mac-qr-restored")
  m.modal = "inviteDevice"
  try await decode("mac-qr-link", suffix: "/#link")
  m.includeNick = true
  try await decode("mac-qr-personal", suffix: "/#link/vera")
  m.modal = "invite"
  guard !m.includeNick else { throw Problem("leaked nickname into general invitation") }
  m.modal = "inviteDevice"
  try await decode("mac-qr-bare-again", suffix: "/#link")
  let devices = Set(m.state.list("devices").filter { $0.s("uid") == m.me }.map(\.id))
  log("PREPARE device link")
  for _ in 0..<180 where m.state.list("tickets").filter({ $0.b("link") }).count < 2 {
    try await Task.sleep(for: .milliseconds(45))
  }
  guard let expired = m.pendingLink else { throw Problem("first approval target") }
  await snap("mac-invite-first")
  _ = try await m.api("deny", ["id": expired.id])
  m.sync()
  for _ in 0..<100 where m.pendingLink?.id == expired.id {
    try await Task.sleep(for: .milliseconds(40))
  }
  guard let request = m.pendingLink, request.id != expired.id, request.s("nick") == "vera" else {
    throw Problem("device request")
  }
  await snap("mac-invite-expired")
  do {
    try await m.decideDevice(expired, approve: true)
    throw Problem("superseded request approved")
  } catch {
    guard error.localizedDescription.contains("Запрос уже изменился") else { throw error }
  }
  m.modal = ""
  try await Task.sleep(for: .milliseconds(350))
  m.modal = "inviteDevice"
  await snap("mac-invite-confirm")
  log("DEVICE CODE " + request.s("code"))
  try await m.decideDevice(request, approve: true)
  for _ in 0..<150 {
    if m.state.list("devices").contains(where: { $0.s("uid") == m.me && !devices.contains($0.id) })
    {
      guard m.modal.isEmpty, m.pendingLink == nil else {
        throw Problem("device prompt remained open")
      }
      try await Task.sleep(for: .milliseconds(950))
      window.setContentSize(previous)
      m.navigate(3)
      m.panel = "5"
      let me = m.me
      let current = m.state.s("device")
      let sessions = m.otherSessions
      guard let other = sessions.first(where: { !devices.contains($0.id) }) else {
        throw Problem("linked browser absent")
      }
      try await m.setDeviceName(other, name: "Рабочий браузер")
      for _ in 0..<100 {
        if m.otherSessions.contains(where: { $0.id == other.id && $0.s("alias") == "Рабочий браузер" }) { break }
        try await Task.sleep(for: .milliseconds(40))
      }
      guard m.otherSessions.contains(where: { $0.id == other.id && $0.s("alias") == "Рабочий браузер" })
      else { throw Problem("missing device alias") }
      try await checkScheduled(m,snap:snap,log:log)
      try await m.changeRoomPin("general", .pin)
      for _ in 0..<100 where m.chat("general").i("pinRank") == 0 {
        try await Task.sleep(for: .milliseconds(40))
      }
      guard m.chat("general").i("pinRank") > 0 else { throw Problem("Mac pin not observed") }
      let (image, _) = try await m.session.data(for: m.request("/preview-wall-dune.jpg"))
      let portrait = "data:image/jpeg;base64," + image.base64EncodedString()
      try await m.setAvatar(portrait, previous: m.user(me).s("avatarVersion"))
      for _ in 0..<110 where m.prefTask != nil || m.user(me).s("avatar") != portrait {
        try await Task.sleep(for: .milliseconds(40))
      }
      guard m.user(me).s("avatar") == portrait else { throw Problem("Mac profile photo not set") }
      log("PREPARE linked room pin")
      await snap("mac-device-list")
      window.setContentSize(NSSize(width: 750, height: 530))
      await snap("mac-devices-small")
      for _ in 0..<340 where m.chat("general").i("pinRank") > 0 || !m.user(me).s("avatar").isEmpty {
        try await Task.sleep(for: .milliseconds(40))
      }
      guard m.chat("general").i("pinRank") == 0 else { throw Problem("WebKit unpin not observed") }
      guard m.user(me).s("avatarVersion").isEmpty, m.profileImage(m.user(me)) == nil else {
        throw Problem("linked WebKit photo removal not observed")
      }
      log("PASS SwiftUI displayed new initials after linked WebKit removed Mac photo")
      log("PASS Mac received removal of its pin by linked WebKit account")
      try await m.disconnectDevices(sessions)
      for _ in 0..<100 where !m.otherSessions.isEmpty {
        try await Task.sleep(for: .milliseconds(40))
      }
      guard m.otherSessions.isEmpty, me == m.me, m.connected, current == m.state.s("device") else {
        throw Problem("wrong device disconnected")
      }
      log("PASS Mac rename linked device and terminate others, current session intact")
      m.navigate(0)
      return
    }
    try await Task.sleep(for: .milliseconds(50))
  }
  throw Problem("new Mac device session")
}

@MainActor func qa(_ m: Model) async {
  let window = App.delegate.window!
  let dest = URL(fileURLWithPath: ProcessInfo.processInfo.environment["SHOTS"]!)
  func snap(_ name: String) async {
    try? await Task.sleep(for: .milliseconds(620))
    let view = DocumentSession.current?.content ?? window.contentView!
    view.layoutSubtreeIfNeeded()
    view.displayIfNeeded()
    guard let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return }
    view.cacheDisplay(in: view.bounds, to: bitmap)
    try? bitmap.representation(using: .png, properties: [:])?.write(
      to: dest.appendingPathComponent(name + ".png"))
  }
  func log(_ msg: String) {
    print(msg)
    fflush(stdout)
  }
  func finish(_ result: Int32) {
    m.stop()
    exit(result)
  }
  window.setContentSize(NSSize(width: 1280, height: 792))
  if let url = ProcessInfo.processInfo.environment["XCN_PEER"] {
    m.page = "join"
    try? await Task.sleep(for: .milliseconds(180))
    m.bonjour.browse()
    for _ in 0..<30 {
      if m.bonjour.entries.values.contains(url) { break }
      try? await Task.sleep(for: .milliseconds(120))
    }
    log(
      m.bonjour.entries.values.contains(url)
        ? "PASS Bonjour discovery" : "SKIP Bonjour, using direct URL")
    let space = m.bonjour.entries.first { $0.value == url }?.key
    let expected = space.flatMap { m.bonjour.nodes[$0] }
    guard space == nil || expected != nil else {
      log("FAIL missing workspace identifier from Bonjour")
      finish(31)
      return
    }
    m.discover(url, expectedNode: UUID().uuidString)
    for _ in 0..<90 where m.discovering { try? await Task.sleep(for: .milliseconds(40)) }
    guard m.page == "join", !m.discovering, m.notice.contains("другой узел") else {
      log("FAIL mismatched Bonjour identifier")
      finish(32)
      return
    }
    m.discover(url, expectedNode: expected)
    for _ in 0..<30 {
      if m.page == "profile" { break }
      try? await Task.sleep(for: .milliseconds(150))
    }
    guard m.page == "profile", m.bonjour.entries.isEmpty, !m.discovering else {
      log("FAIL lookup " + m.notice)
      finish(4)
      return
    }
    log("PASS wrong node rejected, correct workspace opened and discovery stopped")
    var issued = 0
    m.inspectResponse = { operation in
      guard operation == "claimIssued" else { return }
      issued += 1
      if issued == 1 { throw URLError(.networkConnectionLost) }
    }
    m.join("Марк Ветров", "mark", false)
    for _ in 0..<70 {
      if m.page == "chat" { break }
      try? await Task.sleep(for: .milliseconds(150))
    }
    m.inspectResponse = nil
    guard m.page == "chat", issued == 2 else {
      log("FAIL native join " + m.notice)
      finish(5)
      return
    }
    log("PASS native delivered claim lost and recovered on the same device")
    m.show("general")
    m.send(["text": "Второй Mac на связи."])
    for _ in 0..<150 {
      if m.history("general").contains(where: { $0.s("text") == "Отлично, связь есть!" }) { break }
      try? await Task.sleep(for: .milliseconds(180))
    }
    let received = m.history("general").contains(where: { $0.s("text") == "Отлично, связь есть!" })
    log(received ? "PASS native client received reply" : "FAIL native receipt")
    m.logout()
    for _ in 0..<20 {
      if m.page == "start" { break }
      try? await Task.sleep(for: .milliseconds(150))
    }
    finish(received && m.page == "start" ? 0 : 6)
    return
  }
  let local = "http://192.168.1.25:8787"
  guard JoinAddress("  192.168.1.25  ")?.base == local,
    JoinAddress(local + "/#link")?.existing == true,
    JoinAddress(JoinAddress.personal(local,nick:"Соня_2"),fromCode:true)?.suggestedNick == "Соня_2",
    JoinAddress(local+"/#link/Соня_2")?.base == local,
    JoinAddress.personal(local,nick:"ab/c") == local + "/#link",
    ["%E0%A4","ab%2Fcd","ab%0A","a",String(repeating:"x",count:33)].allSatisfy({
      JoinAddress(local + "/#link/" + $0,fromCode:true) == nil
    }),
    JoinAddress(local + "/#m/" + UUID().uuidString + "/7")?.isMessage == true,
    JoinAddress("192.168.1.25", fromCode: true) == nil,
    ["file:///tmp", "http://u:p@192.168.1.25:8787", local + "/other",
      local + "/?secret=hidden", local + "/#unknown", "http://192.168.1.25:99999",
      "несколько слов"].allSatisfy({ JoinAddress($0) == nil })
  else { log("FAIL invitation address validation"); finish(34); return }
  m.testWindowActive = true
  await snap("mac-start")
  window.setContentSize(NSSize(width: 820, height: 560))
  await snap("mac-start-small")
  window.setContentSize(NSSize(width: 1280, height: 792))
  m.testWindowActive = nil
  let invalid = dest.appendingPathComponent("mac-start.png")
  guard (try? InvitationImage.decode(invalid)) == nil else {
    log("FAIL unrelated image accepted as invitation"); finish(35); return
  }
  log("PASS address input, existing profile link, unrelated image rejected")
  m.page = "create"
  await snap("mac-network")
  m.pilot = true
  await snap("mac-network-pilot")
  log("adapters " + m.adapters.map { $0.label }.joined(separator: ", "))
  m.pilot = true
  m.port = ProcessInfo.processInfo.environment["XCN_PORT"] ?? "18879"
  if let ip = ProcessInfo.processInfo.environment["XCN_IP"] {
    m.netID = m.adapters.first { $0.ip == ip }?.id ?? ""
  }
  await m.launch("Вера Котова", "vera", "Маяк")
  for _ in 0..<60 {
    if m.page == "chat" { break }
    try? await Task.sleep(for: .milliseconds(180))
  }
  if m.status != "В сети" {
    log("ERROR " + m.status + " " + m.notice)
    await snap("mac-error")
    finish(1)
    return
  }
  log("READY " + m.base)
  m.show("general")
  for _ in 0..<160 {
    if let q = m.state.list("tickets").first { m.action("approve", ["id": q.id]) }
    if m.history("general").contains(where: { $0.s("text") == "Файл тоже пришёл." })
      && m.history("general").contains(where: { $0.s("text") == "Второй Mac на связи." })
    {
      break
    }
    try? await Task.sleep(for: .milliseconds(200))
  }
  if m.history("general").count < 5 {
    log("ERROR waiting " + m.status + " " + m.notice)
    finish(2)
    return
  }
  for u in m.users where u.id != m.me {
    if let chat = try? await m.api("chat", ["ids": [u.id]]) {
      _ = try? await m.api(
        "send", ["text": "Вижу вас в сети", "room": chat.id, "cid": UUID().uuidString])
    }
  }
  if let chat = try? await m.api(
    "chat", ["title": "Дизайн", "ids": m.users.map(\.id).filter { $0 != m.me }])
  {
    _ = try? await m.api(
      "send", ["room": chat.id, "text": "Здесь можно делиться макетами", "cid": UUID().uuidString])
  }
  if let q = m.history("general").first(where: { $0.s("text").hasPrefix("Проверим") }) {
    _ = try? await m.api("react", ["room": "general", "seq": q.seq, "emoji": "👍"])
  }
  m.send(["text": "Отлично, связь есть!"])
  try? await Task.sleep(for: .milliseconds(2700))
  await snap("mac-1280")
  let app = App.delegate
  m.drafts[m.room] = "Черновик"
  guard app.handle(14, .command), m.edit.seq > 0, app.handle(53, []), m.edit.isEmpty,
    m.drafts[m.room] == "Черновик"
  else {
    log("FAIL edit cancelled draft")
    finish(8)
    return
  }
  m.drafts[m.room] = ""
  m.writing = true
  guard app.handle(126, []), m.edit.seq > 0, app.handle(53, []), app.handle(15, .command),
    m.reply.seq > 0, app.handle(53, [])
  else {
    log("FAIL edit or reply")
    finish(9)
    return
  }
  log("PASS edit shortcut, reply, escape and draft recovery")
  m.menuSeq = m.history(m.room).last?.seq ?? 0
  await snap("mac-actions")
  m.menuSeq = 0
  _ = app.handle(35, [.command, .shift])
  await snap("mac-poll-create")
  m.modal = ""
  m.send([
    "text": "Когда встретимся?",
    "options": ["В пятницу после работы", "В субботу утром", "В воскресенье"], "anonymous": false,
    "multiple": true, "canChange": true,
  ])
  for _ in 0..<80 {
    if m.history("general").last?.i("totalVoters") == 2 { break }
    try? await Task.sleep(for: .milliseconds(160))
  }
  guard let ballot = m.history("general").last, ballot.i("totalVoters") == 2,
    let voters = ballot["voters"] as? [[String]], voters[1].count == 2
  else {
    log("FAIL named ballot from WebKit")
    finish(10)
    return
  }
  log("PASS native open poll, two real WebKit ballots and native voter lists")
  await snap("mac-poll")
  window.setContentSize(NSSize(width: 780, height: 600))
  await snap("mac-narrow")
  window.setContentSize(NSSize(width: 1280, height: 792))
  _ = app.handle(45, [.command, .shift])
  await snap("mac-group")
  m.modal = ""
  _ = app.handle(40, .command)
  m.search = "@yana"
  await snap("mac-search")
  guard let match = m.people(m.search).first, let existing = m.direct(match.id) else {
    log("FAIL contact")
    finish(11)
    return
  }
  m.startChat([match.id])
  guard m.room == existing.id else {
    log("FAIL existing direct")
    finish(12)
    return
  }
  log("PASS group shortcut, contact search and existing private chat")
  m.show("general")
  if let photo = m.history("general").first(where: { !$0.s("file").isEmpty }) {
    _ = try? await m.api("save", ["room": m.me, "cid": UUID().uuidString, "seq": photo.seq])
  }
  m.navigate(1)
  m.send(["text": "Сверить результаты встречи"])
  await snap("mac-saved")
  m.navigate(3)
  m.panel = "3"
  await snap("mac-appearance")
  m.pref("theme", 0)
  m.pref("accent", palette[3])
  m.style("background", "plum")
  m.style("bubbles", "solid")
  m.style("corners", 11)
  await snap("mac-light")
  m.show("general")
  await snap("mac-chat-light")
  guard Stickers.ids.count == 18, Stickers.packs.map(\.id) == ["law", "wtf"],
    Stickers.ids.allSatisfy({ (NSImage(named: $0)?.size.width ?? 0) > 0 })
  else {
    log("FAIL missing sticker")
    finish(16)
    return
  }
  m.openPack(for: "wtf-1")
  await snap("mac-stickers")
  m.openPack(for: "law-6")
  await snap("mac-law-stickers")
  m.drafts[m.room] = "Почти готово"
  m.sendSticker("law-6")
  for _ in 0..<100 {
    if m.history(m.room).last?.s("sticker") == "law-5" { break }
    try? await Task.sleep(for: .milliseconds(140))
  }
  guard m.history("general").last?.s("sticker") == "law-5", m.drafts[m.room] == "Почти готово"
  else {
    log("FAIL sticker receipt or draft")
    finish(17)
    return
  }
  await snap("mac-sticker-message")
  log("PASS 18 sticker resources, Mac → WebKit → Mac law stickers and draft")
  m.drafts[m.room] = ""
  m.modal = "style"
  m.style("background", "ocean", forChat: true)
  m.style("bubbles", "tint", forChat: true)
  await snap("mac-chat-style")
  guard m.chatStyle.s("background") == "ocean", m.baseStyle.s("background") == "plum",
    m.state.obj("settings").obj("chatStyle").obj("rooms").obj("general").s("bubbles") == "tint"
  else {
    log("FAIL chat override")
    finish(14)
    return
  }
  m.resetRoomStyle()
  m.modal = ""
  guard m.chatStyle.s("background") == "plum" else {
    log("FAIL reset")
    finish(15)
    return
  }
  log("PASS per-chat style and reset")
  guard m.state.obj("settings").obj("chatStyle").s("bubbles") == "solid",
    m.state.obj("settings").obj("chatStyle").s("background") == "plum",
    m.state.obj("settings").obj("chatStyle").i("corners") == 11,
    m.state.obj("settings").s("accent") == palette[3]
  else {
    log("FAIL style persistence")
    finish(13)
    return
  }
  log("PASS light theme, custom accent and consecutive appearance changes")
  m.pref("theme", 1)
  m.pref("accent", palette[0])
  m.show("general")
  m.modal = "gallery"
  await snap("mac-gallery")
  m.modal = ""
  do {
    try await checkChatPhoto(m,snap:snap)
    log("PASS local photo in a single chat, reload, invalid replacement, theme switching and cleanup")
    try await checkMyThemes(m,snap:snap)
    log("PASS personal themes, interrupted save, delayed refresh, updates and deletion")
    try await checkFields(m,snap:snap)
    log("PASS Mac relief and wind, preset round trip, dark and light themes")
  } catch {
    log("FAIL ambient field " + error.localizedDescription)
    finish(22)
    return
  }
  let walls = ["sumi", "chrome", "dune", "grove"]
  guard walls.allSatisfy({ (NSImage(named:"wall-" + $0 + ".jpg")?.size.width ?? 0) >= 1024 }),
        ChatDesign.presets.count == 12,
        let design = ChatDesign.presets.first(where: { $0.design.background == "grove" })?.design else {
    log("FAIL missing art or design preset")
    finish(22)
    return
  }
  log("PASS 12 presets, 6 animations and 4 photo wallpapers")
  m.updateStyle(design.fields, in:m.room)
  m.modal = "style"
  await snap("mac-art")
  m.modal = ""
  m.updateStyle(design.fields, in: m.room)
  guard let _ = try? await m.api("send", ["room": m.room, "cid": UUID().uuidString, "design":design.fields]),
    let _ = try? await m.api("send", ["room":m.room, "cid": UUID().uuidString, "text":"@lev как тебе такая тема?"])
  else {
    log("FAIL native shared design")
    finish(18)
    return
  }
  await snap("mac-theme-card")
  guard let last = m.history(m.room).last, let tags = last["mentions"] as? [String], tags.count == 1,
        m.user(tags[0]).s("nick") == "lev",
        m.history(m.room).contains(where: { ChatDesign(settings: $0.obj("design")) == design })
  else {
    log("FAIL native mention or design sync")
    finish(19)
    return
  }
  log("PASS native shared design and mentions")
  m.drafts[m.room] = "Черновик основного чата"
  m.openDiscussion(last)
  for _ in 0..<45 {
    if !m.discussion.loading { break }
    try? await Task.sleep(for:.milliseconds(100))
  }
  m.respond(last,quote:"такая тема")
  m.drafts[m.draftKey] = "Оставим эту тему"
  m.send()
  for _ in 0..<70 {
    if m.discussion.comments.last?.s("quote") == "такая тема" {break}
    try? await Task.sleep(for:.milliseconds(120))
  }
  await snap("mac-thread")
  guard m.discussion.comments.last?.s("quote") == "такая тема",
        m.discussion.comments.last?.i("thread") == last.seq else {
    log("FAIL native comment and quote " + m.notice)
    finish(23)
    return
  }
  m.closeDiscussion()
  guard m.drafts[m.room] == "Черновик основного чата",
        !m.history(m.room).contains(where: {$0.s("text") == "Оставим эту тему"}),
        m.history(m.room).first(where: {$0.seq == last.seq})?.i("comments") == 1 else {
    log("FAIL native draft or comment isolation")
    finish(24)
    return
  }
  log("PASS native comment, selected quote, counter and separate draft")
  m.drafts[m.room] = ""
  await snap("mac-discussion")
  do {
    let request = try await m.api("join", ["nick":"mark","link":true,"assisted":true])
    for _ in 0..<50 {
      if m.state.list("tickets").contains(where: { $0.b("assisted") }) { break }
      try? await Task.sleep(for: .milliseconds(100))
    }
    guard let q = m.state.list("tickets").first(where: { $0.b("assisted") }), q.s("code").isEmpty else {
      throw Problem("missing private host approval")
    }
    await snap("mac-recovery")
    _ = try await m.api("approve", ["id":q.id, "code":request.s("code")])
    let result = try await m.api("claim", ["key":request.s("key")])
    guard result.b("ok") else { throw Problem("recovery failed") }
    log("PASS native organizer assisted recovery after logout")
  } catch {
    log("FAIL native recovery " + error.localizedDescription)
    finish(20)
    return
  }
  m.modal = "tasks"
  await snap("mac-tasks-editor")
  m.modal = ""
  do {
    let posted = try await m.api("send", ["room": m.room, "cid": UUID().uuidString,
      "text":"Подготовка к показу", "tasks":["Подготовить зал", "Проверить звук", "Встретить гостей"]])
    _ = try await m.api("task", ["room": m.room, "seq":posted.seq, "index":0, "action":"take"])
    for _ in 0..<140 {
      if let entry = m.history(m.room).first(where: { $0.seq == posted.seq }),
         entry.list("tasks").count == 3,
         !entry.list("tasks")[0].s("assignee").isEmpty,
         m.user(entry.list("tasks")[1].s("assignee")).s("nick") == "yana" {
        log("PASS SwiftUI and WebKit assigned different tasks on one list")
        await snap("mac-tasks")
        break
      }
      try? await Task.sleep(for: .milliseconds(120))
    }
    guard let list = m.history(m.room).first(where: { $0.seq == posted.seq }),
          list.list("tasks").count == 3,
          !list.list("tasks")[0].s("assignee").isEmpty,
          m.user(list.list("tasks")[1].s("assignee")).s("nick") == "yana"
    else { throw Problem("missing shared task") }
    m.drafts[m.draftKey] = "Проверить свет"
    m.respond(list, editMode: true)
    m.editText = "Показ в пятницу"
    _ = try await m.api("edit", ["room": m.room, "seq": posted.seq, "text": "Показ в субботу"])
    m.send()
    for _ in 0..<80 where m.editingBusy { try? await Task.sleep(for: .milliseconds(60)) }
    guard m.editor.conflict == "Показ в субботу", m.editText == "Показ в пятницу",
          m.drafts[m.draftKey] == "Проверить свет" else { throw Problem("missing edit comparison") }
    let source = m.room
    m.show(m.me)
    guard m.edit.isEmpty && m.editText.isEmpty else { throw Problem("edit appeared in another room") }
    m.show(source)
    guard m.editor.conflict == "Показ в субботу", m.editText == "Показ в пятницу"
      else { throw Problem("lost edit on navigation") }
    m.send()
    guard m.modal == "compareEdit" else { throw Problem("edit confirmation bypassed") }
    await snap("mac-edit-compare")
    m.modal = ""
    m.saveEdit(useMine: true)
    m.editText = "Показ в пятницу в семь"
    for _ in 0..<80 where m.editingBusy { try? await Task.sleep(for: .milliseconds(60)) }
    guard m.edit.s("text") == "Показ в пятницу", m.editText == "Показ в пятницу в семь",
          m.editor.conflict == nil else { throw Problem("late reply overwrote editor") }
    m.send()
    m.openDiscussion(list)
    for _ in 0..<80 where m.edits[source]?.request != nil {
      try? await Task.sleep(for: .milliseconds(60))
    }
    m.closeDiscussion()
    guard m.edit.isEmpty, m.drafts[m.draftKey] == "Проверить свет"
      else { throw Problem("completed edit restored on thread close") }
    let latest = try await m.api("sync", ["cursor": 0])
    guard let updated = latest.list("messages").first(where: { $0.seq == posted.seq }),
      updated.s("text") == "Показ в пятницу в семь",
      updated.list("tasks").map({ $0.s("assignee") }) == list.list("tasks").map({ $0.s("assignee") })
      else { throw Problem("edit lost task assignments") }
    // Long comparison must reveal the change, even after a composed emoji.
    let prefix = String(repeating: "Какие планы на следующую неделю? ", count: 135) + "👨‍👩‍👧 Встречаемся в "
    let suffix = " после работы. " + String(repeating: "Обсудим расписание. ", count: 100)
    let local = prefix + "пятницу" + suffix
    let remote = prefix + "субботу" + suffix
    guard (local as NSString).substring(with: changedTextRange(local, comparedTo: remote)) == "пятницу",
      (remote as NSString).substring(with: changedTextRange(remote, comparedTo: local)) == "субботу",
      ("Семья 👨‍👩‍👦" as NSString).substring(with: changedTextRange("Семья 👨‍👩‍👦", comparedTo: "Семья 👨‍👩‍👧")) == "👨‍👩‍👦"
      else { throw Problem("partial character in edit comparison") }
    m.editor = MessageEdit(message: ["seq": posted.seq, "room": source], text: local,
                           conflict: remote.trimmingCharacters(in: .whitespacesAndNewlines))
    m.modal = "compareEdit"
    await snap("mac-edit-words")
    m.modal = ""
    m.cancelAction()
    guard let imagePath = ProcessInfo.processInfo.environment["SAMPLE"]
      else { throw Problem("missing sample") }
    m.upload(URL(fileURLWithPath: imagePath))
    for _ in 0..<100 {
      if let last = m.history(m.room).last, last.s("uid") == m.me, last["file"] != nil { break }
      try? await Task.sleep(for: .milliseconds(80))
    }
    guard let file = m.history(m.room).last, file.editable, file["file"] != nil, file.s("text").isEmpty
      else { throw Problem("missing attachment") }
    m.respond(file, editMode: true)
    m.editText = "Логотип для макета"
    m.send()
    for _ in 0..<60 where m.editingBusy { try? await Task.sleep(for: .milliseconds(70)) }
    let withCaption = try await m.api("sync", ["cursor": 0])
    guard let updatedFile = withCaption.list("messages").first(where: { $0.seq == file.seq }),
      updatedFile.s("text") == "Логотип для макета", updatedFile.s("file") == file.s("file")
      else { throw Problem("failed to set caption") }
    m.respond(updatedFile, editMode: true)
    m.editText = ""
    guard m.removingCaption else { throw Problem("incorrect caption control") }
    m.send()
    for _ in 0..<60 where m.editingBusy { try? await Task.sleep(for: .milliseconds(70)) }
    let withoutCaption = try await m.api("sync", ["cursor": 0])
    guard let bare = withoutCaption.list("messages").first(where: { $0.seq == file.seq }),
      bare.s("text").isEmpty, bare.s("file") == file.s("file"),
      m.drafts[m.draftKey] == "Проверить свет"
      else { throw Problem("caption removal affected file or draft") }
    log("PASS native photo upload, caption, caption removal and original draft")
    m.drafts[m.draftKey] = ""
    log("PASS native conflicting edits, continued typing, thread return, original draft and task assignments")
  } catch {
    log("FAIL native task list " + error.localizedDescription)
    finish(25)
    return
  }
  do {
    try await checkReconnect(m, op: "send")
    try await checkReconnect(m, op: "sync")
    log("PASS native resume with stalled send, lost acknowledgement and stalled sync")
    m.socket?.cancel(with: .goingAway, reason: nil)
    for _ in 0..<35 where m.retryAt == nil { try await Task.sleep(for: .milliseconds(20)) }
    guard m.status == "Нет связи", m.retryAt != nil else { throw Problem("missing offline status") }
    guard !m.users.contains(where: { m.isOnline($0) }),
          m.presence(["online":true]) == "Статус неизвестен"
      else { throw Problem("stale offline presence") }
    m.send(["text": "Проверьте, дошло ли сообщение"])
    guard let pending = m.queue.first else { throw Problem("missing pending message") }
    await snap("mac-network-retry")
    m.retrySend(pending.s("cid"))
    for _ in 0..<70 where !m.queue.isEmpty || m.status != "В сети" {
      try await Task.sleep(for: .milliseconds(50))
    }
    let snapshot = try await m.api("sync", ["cursor":0])
    guard m.status == "В сети", m.retryAt == nil, m.queue.isEmpty,
      snapshot.list("messages").filter({$0.s("cid") == pending.s("cid")}).count == 1
      else { throw Problem("manual reconnect did not deliver once") }
    log("PASS native offline banner, manual reconnect and single delivery")
    let tooLong = "План встречи · " + String(repeating: "обсудить детали, ", count: 750)
    let after = "Отправка после ошибки"
    m.cancelAction()
    m.send(["text": tooLong])
    m.send(["text": after])
    for _ in 0..<90 where !m.history(m.room).contains(where: { $0.s("text") == after }) {
      try await Task.sleep(for: .milliseconds(40))
    }
    guard m.queue.count == 1, let rejected = m.pendingHere.first,
      rejected.s("text") == tooLong, rejected.s("error").contains("12 000"),
      m.history(m.room).filter({ $0.s("text") == after }).count == 1
    else { throw Problem("failed sends blocked native queue") }
    let id = rejected.s("cid")
    await snap("mac-outbox")
    let destination = m.room
    m.navigate(3)
    m.panel = "6"
    guard !m.returnText(id), m.queue.count == 1 else { throw Problem("draft in wrong room") }
    await snap("mac-outbox-list")
    m.openChat(destination)
    m.drafts[m.draftKey] = "Другой текст"
    guard !m.returnText(id), m.drafts[m.draftKey] == "Другой текст"
    else { throw Problem("existing draft overwritten") }
    m.drafts[m.draftKey] = ""
    guard m.returnText(id), m.drafts[m.draftKey] == tooLong, m.queue.isEmpty
    else { throw Problem("native draft recovery failed") }
    let cache = try Data(contentsOf: m.cache).json
    guard cache.list("queue").isEmpty, cache.obj("drafts").s(m.draftKey) == tooLong
    else { throw Problem("native draft recovery not persisted") }
    m.drafts[m.draftKey] = ""
    m.persist()
    try checkCacheFailure()
    log("PASS native failure, subsequent delivery, draft restoration and denied cache write")
    try await checkTransfers(m, snap: snap)
    try await checkBatch(m, snap: snap)
    try await checkPlaybackBar(m, snap: snap)
    log("PASS Mac continuous playback, paused skips, exact jump, removed source and group access loss")
    try await checkWithdrawal(m)
    log("PASS Mac countdown, single join, offline resume, lost cancel receipt and retry")
    log("PASS native batch review, ordering, first caption and quote, skip, retry, retyped draft and cancellation")
    log("PASS native transfer retry, independent rooms, deleted thread, cancellation and local AAC preview")
    try await checkLongText(m, snap: snap)
    log("PASS native 12000 scalars, long edits, UTF-8 documents, quote, newer draft and queue recovery")
    try await checkReader(m, snap: snap)
    log("PASS native document reading, search, zoom, selection, BOM, 1251, deletion and room change")
    try await checkMessageReading(m, snap:snap)
    log("PASS native excerpts, mentions, message reader, selected quote, same-length update and deletion")
    try await checkConversationSearch(m, snap: snap)
    log("PASS native search, 105 results, paging, filters, 106 comments, jumps, quotes, stale response, saved and deletion")
    log("PASS native global query, 4 pages, keyboard, saved, draft, filters, late response and comment deletion")
    try await checkIncomingScroll(m, log: log)
    log("PASS native reader holds their place on incoming messages and follows new arrivals after returning to the end")
    log("PREPARE unread threads")
    try await checkUnreadThreads(m, snap: snap)
    log("PASS native 129 unseen main posts, oldest and mentioned, context return, live receipts, in-band heartbeat and no reconnect")
    log("PASS native simulated window focus, 106 comments, lost receipt, return, resume and latest")
    try await checkMessageAlerts(m, log: log, snap: snap)
    log("PASS native targeted alerts, private text, session check, link into thread and retained draft")
    try checkMotionPause()
    log("PASS paused animation, window exposure, resume after sleep and clock changes")
    try checkLocalDay()
    log("PASS local midnight, daylight saving, year change, sender grouping")
    try checkHistoryIndex()
    log("PASS 83 groups, 4980 posts, history gaps, edits, deletion, paging, late history and membership loss")
    try await checkRoomPins(m, snap: snap)
    log("PASS native pins, group profile, avatar crop, departure, stale roster admin handover, forwarding after a lost response, private return point and message links")
    try await checkFolderChanges(m, snap: snap)
    log("PASS native folder create, retry, move, remote update, delete conflict and fallback to all")
    try await checkDeliveryReceipts(m)
    log("PASS Mac batched delivery, lost response, legacy hub, seen preserved")
    try await checkPreferenceChanges(m)
    try await checkStyleSync(m,snap:snap)
    log("PASS concurrent room themes and delayed preference receipt")
    log("PASS native privacy settings, delayed reply and rollback after rejection")
  } catch {
    log("FAIL native reconnect " + error.localizedDescription)
    finish(26)
    return
  }
  m.navigate(2)
  m.panel = "work"
  await snap("mac-folders")
  do {
    try await checkInvitation(m,snap:snap,dest:dest,log:log)
    log("PASS QR decoded with and without WebSocket, small window and reconnect")
  } catch {
    log("FAIL QR " + error.localizedDescription)
    finish(7)
    return
  }
  log("PASS SwiftUI")
  finish(0)
}
