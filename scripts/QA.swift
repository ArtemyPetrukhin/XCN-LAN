import SwiftUI

@MainActor func qa(_ m: Model) async {
  let window = App.delegate.window!
  let dest = URL(fileURLWithPath: ProcessInfo.processInfo.environment["SHOTS"]!)
  func snap(_ name: String) async {
    try? await Task.sleep(for: .milliseconds(620))
    let view = window.contentView!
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
    m.bonjour.browse()
    for _ in 0..<30 {
      if m.bonjour.entries.values.contains(url) { break }
      try? await Task.sleep(for: .milliseconds(120))
    }
    log(
      m.bonjour.entries.values.contains(url)
        ? "PASS Bonjour discovery" : "SKIP Bonjour, using direct URL")
    m.discover(url)
    for _ in 0..<30 {
      if m.page == "profile" { break }
      try? await Task.sleep(for: .milliseconds(150))
    }
    guard m.page == "profile" else {
      log("FAIL lookup " + m.notice)
      finish(4)
      return
    }
    m.join("Марк Ветров", "mark", false)
    for _ in 0..<70 {
      if m.page == "chat" { break }
      try? await Task.sleep(for: .milliseconds(150))
    }
    guard m.page == "chat" else {
      log("FAIL native join " + m.notice)
      finish(5)
      return
    }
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
  await snap("mac-start")
  m.page = "create"
  await snap("mac-network")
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
  let walls = ["sumi", "chrome", "dune", "grove"]
  guard walls.allSatisfy({ (NSImage(named:"wall-" + $0 + ".jpg")?.size.width ?? 0) >= 1024 }),
        ChatDesign.presets.count == 10,
        let design = ChatDesign.presets.first(where: { $0.design.background == "grove" })?.design else {
    log("FAIL missing art or design preset")
    finish(22)
    return
  }
  log("PASS 10 presets and 4 photo wallpapers")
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
  } catch {
    log("FAIL native task list " + error.localizedDescription)
    finish(25)
    return
  }
  m.navigate(2)
  m.panel = "work"
  await snap("mac-folders")
  m.navigate(0)
  m.modal = "invite"
  await snap("mac-qr")
  let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil)
  if let shot = CIImage(contentsOf: dest.appendingPathComponent("mac-qr.png")),
    let code = detector?.features(in: shot).first as? CIQRCodeFeature,
    code.messageString == m.base + "/"
  {
    log("PASS QR decoded")
  } else {
    log("FAIL QR")
    finish(7)
    return
  }
  log("PASS SwiftUI")
  finish(0)
}
