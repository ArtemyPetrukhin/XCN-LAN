import AppKit
import Combine
import SwiftUI

struct PlainDocument: Sendable {
  static let limit = 2 * 1024 * 1024
  static func supportedName(_ item: Obj) -> Bool {
    ["txt", "md", "markdown", "csv", "log", "srt", "json"].contains(
      (item.s("filename") as NSString).pathExtension.lowercased())
  }
  static func readable(_ item: Obj) -> Bool {
    let mime = item.s("mime")
    return item.i("size") > 0 && item.i("size") <= limit && supportedName(item)
      && !["audio/", "image/", "video/"].contains { mime.hasPrefix($0) }
  }
  let text: String
  let encoding: String
  let lines: Int
  let parts: [Int]
  let length: Int

  init(message: String) {
    text = message
    length = message.utf16.count
    parts = [0]
    encoding = ""
    lines = 1
  }

  init?(_ data: Data, legacy: Bool = false) {
    guard !data.isEmpty, data.count <= Self.limit else { return nil }
    let format: String.Encoding
    if legacy {
      encoding = "Windows-1251"
      format = .windowsCP1251
    } else if data.starts(with: [255, 254]) || data.starts(with: [254, 255]) {
      encoding = data.first == 255 ? "UTF-16LE" : "UTF-16BE"
      format = .utf16
    } else {
      encoding = "UTF-8"
      format = .utf8
    }
    guard var decoded = String(data: data, encoding: format) else { return nil }
    if decoded.unicodeScalars.first?.value == 0xfeff { decoded.unicodeScalars.removeFirst() }
    var count = 1
    var cr = false
    let source = decoded as NSString
    var offsets = [0]
    var previous = 0
    var end = 0
    var line = 1
    var paragraph = 0
    var word = 0
    length = source.length
    for scalar in decoded.unicodeScalars {
      let n = scalar.value
      end += n > 65535 ? 2 : 1
      if n < 9 || n == 11 || (n > 13 && n < 32) || n == 127 { return nil }
      if n == 13 || (n == 10 && !cr) { count += 1 }
      cr = n == 13
      if end == length || (cr && source.character(at: end) == 10) { continue }
      if n == 13 || n == 10 { paragraph = end }
      if n == 32 || n == 9 { word = end }
      if end - previous < 48000 && count - line < 1500 { continue }
      let cut: Int
      if paragraph > max(previous, end - 12000) {
        cut = paragraph
      } else if word > max(previous, end - 3000) {
        cut = word
      } else {
        let cluster = source.rangeOfComposedCharacterSequence(at: min(end, previous + 48000))
        cut = cluster.location > previous ? cluster.location : end
      }
      offsets.append(cut)
      previous = cut
      line = count
    }
    parts = offsets
    lines = count
    text = decoded
  }

  func range(_ part: Int, including active: NSRange?) -> NSRange {
    let first = parts[part]
    var end = part + 1 < parts.count ? parts[part + 1] : length
    if let active, active.location >= first, active.location < end {
      end = max(end, NSMaxRange(active))
    }
    return NSRange(location: first, length: end - first)
  }

  func matches(_ query: String) -> [NSRange] {
    if query.isEmpty { return [] }
    let source = text as NSString
    var start = 0
    var ranges = [NSRange]()
    while start < source.length && ranges.count <= 10000 {
      if Task.isCancelled { return [] }
      let result = source.range(
        of: query, options: [.caseInsensitive, .literal],
        range: NSRange(location: start, length: source.length - start))
      if result.location == NSNotFound || result.length == 0 { break }
      ranges.append(result)
      start = NSMaxRange(result)
    }
    return ranges
  }
}

private final class ReadingPanel: NSPanel {
  var handle: ((NSEvent) -> Bool)?
  override var canBecomeKey: Bool { true }
  override func sendEvent(_ event: NSEvent) {
    if event.type == .keyDown, attachedSheet == nil, handle?(event) == true { return }
    super.sendEvent(event)
  }
}

@MainActor final class DocumentSession: NSObject, ObservableObject, NSWindowDelegate {
  static var current: DocumentSession?
  let model: Model, isMessage: Bool, context: String
  @Published private(set) var item: Obj
  @Published var selection = ""
  private var updates: AnyCancellable?
  private var contextWatch: AnyCancellable?
  private var watch: AnyCancellable?
  private var request: Task<Void, Never>?
  private var searchTask: Task<Void, Never>?
  private var legacy: Data?
  private var window: ReadingPanel?
  var content: NSView? { window?.contentView }
  @Published private(set) var document: PlainDocument?
  @Published private(set) var error = ""
  @Published private(set) var canTryLegacy = false
  @Published var query = "" { didSet { if oldValue != query { find() } } }
  @Published private(set) var matches = [NSRange]()
  @Published private(set) var index = 0
  @Published var focus = 0
  @Published var zoom = 17
  @Published var part = 0
  var count: Int { min(matches.count, 10000) }
  var active: NSRange? { matches.indices.contains(index) ? matches[index] : nil }
  var resultTitle: String {
    if query.isEmpty { return "" }
    if count == 0 { return "Нет совпадений" }
    return "\(index+1) / \(count)" + (matches.count > count ? "+" : "")
  }
  var title: String {
    if !isMessage { return item.s("filename") }
    let author = model.saved && !item.s("author").isEmpty ? item.s("author") : item.s("uid")
    return author == model.me ? "Вы" : model.user(author).s("name")
  }
  var info: String {
    let when = ChatClock.shared.stamp(item).full
    return when + (item.b("edited") ? " · Изменено" : "")
  }
  var canRespond: Bool {
    isMessage && !model.readOnly && model.draftKey == context && model.recording == nil
      && model.edit.seq == 0 && !item.b("deleted")
  }
  var quoteTooLong: Bool { selection.unicodeScalars.count > 500 }
  var actionTitle: String {
    if quoteTooLong { return "\(selection.unicodeScalars.count) / 500" }
    return selection.isEmpty ? "Ответить" : "Цитировать"
  }
  func respond() {
    guard canRespond, !quoteTooLong, Self.current === self,
      selection.isEmpty || item.s("text").contains(selection)
    else { return }
    let message = item
    let selected = selection
    close()
    model.respond(message, quote: selected)
  }
  func pick() {
    guard canRespond, Self.current === self else { return }
    let message = item
    close()
    model.beginQuote(message)
  }
  init(_ item: Obj, model: Model, message: Bool = false) {
    self.item = item
    self.model = model
    self.isMessage = message
    self.context = model.draftKey
  }

  static func openMessage(_ item: Obj, model: Model, search: String = "") {
    guard item.s("room") == model.room, !model.chat(model.room).isEmpty else { return }
    let currentItem = model.book.message(item.seq) ?? item
    guard !currentItem.b("deleted"), !currentItem.s("text").isEmpty else { return }
    current?.close()
    let instance = DocumentSession(currentItem, model: model, message: true)
    current = instance
    instance.document = PlainDocument(message: currentItem.s("text"))
    instance.query = String(search.prefix(256))
    instance.present()
  }

  static func open(_ item: Obj, model: Model) {
    guard PlainDocument.readable(item), item.s("room") == model.room,
      !model.chat(model.room).isEmpty,
      model.book.message(item.seq)?.b("deleted") != true
    else { return }
    current?.close()
    let instance = DocumentSession(item, model: model)
    current = instance
    instance.present()
  }
  private func present() {
    let screen =
      NSApp.keyWindow?.screen?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1100, height: 800)
    let rect = NSRect(
      x: 0, y: 0, width: min(760, screen.width - 50), height: min(810, screen.height - 78))
    let panel = ReadingPanel(
      contentRect: rect, styleMask: [.titled, .closable, .resizable, .fullSizeContentView],
      backing: .buffered, defer: false)
    panel.isReleasedWhenClosed = false
    panel.minSize = NSSize(width: 510, height: 370)
    panel.title = title
    panel.titleVisibility = .hidden
    panel.titlebarAppearsTransparent = true
    panel.appearance = App.delegate.window?.effectiveAppearance
    panel.backgroundColor = NSColor(Color.canvas)
    panel.delegate = self
    panel.handle = { [weak self] in self?.handle($0) ?? false }
    let host = NSHostingView(rootView: DocumentReader(session: self).environmentObject(model))
    host.sizingOptions = []
    panel.contentView = host
    panel.setFrameOrigin(NSPoint(x: screen.midX - rect.width / 2, y: screen.midY - rect.height / 2))
    window = panel
    App.delegate.window?.addChildWindow(panel, ordered: .above)
    panel.makeKeyAndOrderFront(nil)
    watch = model.watchMedia(item) { [weak self] in self?.close() }
    guard Self.current === self else { return }
    if !isMessage {
      load()
      return
    }
    updates = model.$book.sink { [weak self] book in
      guard let self, let change = book.message(self.item.seq),
        Self.current === self
      else { return }
      let text = change.s("text")
      guard !change.b("deleted"), !text.isEmpty else {
        self.close()
        return
      }
      if !text.utf8.elementsEqual(self.item.s("text").utf8) {
        self.item = change
        self.selection = ""
        self.document = PlainDocument(message: text)
        self.find()
      }
    }
    let origin = model.discussion.seq
    contextWatch = model.$discussion.filter { $0.seq != origin }.first().sink { [weak self] _ in
      self?.close()
    }
  }
  func windowWillClose(_ notification: Notification) {
    watch = nil
    updates = nil
    contextWatch = nil
    request?.cancel()
    searchTask?.cancel()
    if let panel = window { panel.parent?.removeChildWindow(panel) }
    window?.contentView = nil
    window = nil
    legacy = nil
    document = nil
    selection = ""
    if Self.current === self { Self.current = nil }
  }
  func close() { window?.close() }

  private func handle(_ event: NSEvent) -> Bool {
    if let input = window?.firstResponder as? NSTextView, input.hasMarkedText() { return false }
    if event.keyCode == 53 {
      if !query.isEmpty { query = "" } else { close() }
      return true
    }
    guard event.modifierFlags.contains(.command) else { return false }
    switch event.keyCode {
    case 3: focus += 1
    case 5: step(event.modifierFlags.contains(.shift) ? -1 : 1)
    case 24: zoom = min(27, zoom + 2)
    case 27: zoom = max(13, zoom - 2)
    case 29: zoom = 17
    case 13: close()
    default: return false
    }
    return true
  }

  func load() {
    request?.cancel()
    error = ""
    legacy = nil
    canTryLegacy = false
    let device = model.state.s("device")
    request = Task {
      do {
        let data = try await model.file(item, false)
        try Task.checkCancellation()
        guard data.count == item.i("size"), data.count <= PlainDocument.limit else {
          error = "Размер файла изменился"
          return
        }
        let result = await Task.detached(priority: .userInitiated) { PlainDocument(data) }.value
        guard !Task.isCancelled, Self.current === self, device == model.state.s("device") else {
          return
        }
        if let result {
          document = result
        } else {
          if !data.contains(where: { $0 < 9 || $0 == 11 || ($0 > 13 && $0 < 32) || $0 == 127 }) {
            legacy = data
            canTryLegacy = true
          }
          error = "Не удалось распознать текст"
        }
      } catch {
        if !Task.isCancelled { self.error = "Не удалось загрузить файл" }
      }
    }
  }
  func tryLegacy() {
    guard let raw = legacy else { return }
    legacy = nil
    canTryLegacy = false
    request = Task {
      let result = await Task.detached(priority: .userInitiated) {
        PlainDocument(raw, legacy: true)
      }.value
      guard !Task.isCancelled, Self.current === self else { return }
      if let result {
        document = result
        error = ""
      }
    }
  }

  private func find() {
    searchTask?.cancel()
    index = 0
    matches = []
    guard let document, !query.isEmpty else { return }
    let needle = query
    searchTask = Task {
      do { try await Task.sleep(for: .milliseconds(95)) } catch { return }
      let job = Task.detached(priority: .userInitiated) { document.matches(needle) }
      let results = await withTaskCancellationHandler(
        operation: { await job.value }, onCancel: { job.cancel() })
      if !Task.isCancelled && needle == query {
        matches = results
        reveal()
      }
    }
  }
  func step(_ direction: Int) {
    guard count > 0 else { return }
    index = (index + count + direction) % count
    reveal()
  }
  private func reveal() {
    if let document, let active {
      part = document.parts.lastIndex(where: { $0 <= active.location }) ?? 0
    }
  }
}

private struct DocumentReader: View {
  @ObservedObject var session: DocumentSession
  @EnvironmentObject var m: Model
  @FocusState private var searching: Bool
  @State private var copied = false
  var body: some View {
    VStack(spacing: 0) {
      HStack(spacing: 12) {
        Image(systemName: session.isMessage ? "message" : "doc.text").font(.system(size: 22))
          .foregroundStyle(m.accent)
        VStack(alignment: .leading, spacing: 3) {
          Text(verbatim: session.title).font(.system(size: 15, weight: .semibold))
            .lineLimit(1).truncationMode(.middle)
          if session.isMessage {
            Text(session.info).font(.caption).foregroundStyle(Color.muted)
          } else if let document = session.document {
            Text(document.encoding + " · Строк " + String(document.lines)).font(.caption)
              .foregroundStyle(Color.muted)
          }
        }.help(session.title)
        Spacer(minLength: 8)
        if session.isMessage {
          if session.canRespond { Icon("text.quote", "Выбрать цитату") { session.pick() } }
        } else {
          Icon("arrow.down.circle", "Скачать оригинал") { m.download(session.item) }
        }
      }.padding(.leading, 82).padding(.trailing, 16).frame(height: 62).background(Color.sidebar)
      if let document = session.document {
        searchBar
        DocumentText(
          document: document, part: session.part, zoom: session.zoom, hit: session.active,
          accent: m.accent, session: session
        )
        .padding(.vertical, 10).frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityLabel(session.isMessage ? "Текст сообщения" : "Текст документа")
        .onChange(of: document.text) { copied = false }
        HStack(spacing: 6) {
          Icon("minus", "Уменьшить шрифт") { session.zoom = max(13, session.zoom - 2) }.disabled(
            session.zoom <= 13)
          Button(String(session.zoom)) { session.zoom = 17 }
            .frame(minWidth: 28).monospacedDigit().help("Сбросить размер шрифта")
          Icon("plus", "Увеличить шрифт") { session.zoom = min(27, session.zoom + 2) }.disabled(
            session.zoom >= 27)
          if document.parts.count > 1 {
            Spacer()
            Icon("chevron.left", "Предыдущая часть") { session.part -= 1 }.disabled(
              session.part == 0)
            Text("\(session.part + 1) / \(document.parts.count)").monospacedDigit()
              .accessibilityLabel("Часть \(session.part+1) из \(document.parts.count)")
            Icon("chevron.right", "Следующая часть") { session.part += 1 }.disabled(
              session.part + 1 >= document.parts.count)
          }
          Spacer()
          Button {
            copyText(document.text)
            copied = true
          } label: {
            Label(
              copied ? "Скопировано" : "Копировать",
              systemImage: copied ? "checkmark" : "doc.on.doc"
            )
            .fontWeight(.medium).foregroundStyle(m.accent)
          }.accessibilityLabel("Копировать весь текст")
            .task(id: copied) {
              if copied {
                do {
                  try await Task.sleep(for: .seconds(2))
                  copied = false
                } catch {}
              }
            }
          if session.canRespond {
            Button {
              session.respond()
            } label: {
              Label(
                session.actionTitle,
                systemImage: session.selection.isEmpty ? "arrowshape.turn.up.left" : "text.quote"
              )
              .fontWeight(.semibold)
              .padding(.horizontal, 13).frame(height: 34)
              .foregroundStyle(session.quoteTooLong ? Color.danger : Color.onAccent)
              .background(session.quoteTooLong ? Color.surface : m.accent, in: Capsule())
            }.padding(.leading, 10).disabled(session.quoteTooLong)
              .help(session.quoteTooLong ? "Выделите до 500 знаков" : session.actionTitle)
          }
        }.padding(.horizontal, 20).frame(height: 52).background(Color.sidebar)
      } else {
        VStack(spacing: 16) {
          if session.error.isEmpty {
            ProgressView("Загрузка…")
          } else {
            Image(systemName: "doc.text").font(.system(size: 35)).foregroundStyle(Color.muted)
            Text(session.error).fontWeight(.semibold)
            if session.canTryLegacy {
              Button("Прочитать как Windows-1251") { session.tryLegacy() }.foregroundStyle(m.accent)
            }
            Button("Повторить") { session.load() }.foregroundStyle(m.accent)
          }
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }.buttonStyle(.plain).tint(m.accent).foregroundStyle(Color.text)
      .background(Color.canvas).ignoresSafeArea()
  }
  private var searchBar: some View {
    HStack(spacing: 6) {
      Image(systemName: "magnifyingglass").foregroundStyle(Color.muted)
      TextField(
        "Найти в тексте",
        text: Binding(get: { session.query }, set: { session.query = String($0.prefix(256)) })
      )
      .textFieldStyle(.plain).focused($searching)
      .onSubmit { session.step(NSEvent.modifierFlags.contains(.shift) ? -1 : 1) }
      .onChange(of: session.focus) { searching = true }
      .onChange(of: searching) {
        if searching {
          NSApp.keyWindow?.firstResponder?.tryToPerform(#selector(NSText.selectAll(_:)), with: nil)
        }
      }
      if !session.query.isEmpty {
        Button {
          session.query = ""
          searching = true
        } label: {
          Image(systemName: "xmark.circle.fill").foregroundStyle(Color.muted)
        }
        .accessibilityLabel("Очистить поиск")
        Text(session.resultTitle).monospacedDigit().font(.caption).foregroundStyle(Color.muted)
      }
      Icon("chevron.up", "Предыдущее совпадение") { session.step(-1) }.disabled(session.count == 0)
      Icon("chevron.down", "Следующее совпадение") { session.step(1) }.disabled(session.count == 0)
    }.padding(.leading, 14).padding(.trailing, 6).frame(height: 40)
      .background(Color.surface, in: RoundedRectangle(cornerRadius: 12))
      .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(searching ? m.accent : .clear))
      .padding(.horizontal, 22).padding(.top, 16)
  }
}

// NSTextView keeps selection and standard copy shortcuts. Highlight the current
// result through the layout manager so it never changes the selected string.
private struct DocumentText: NSViewRepresentable {
  let document: PlainDocument, part: Int, zoom: Int, hit: NSRange?, accent: Color
  let session: DocumentSession
  @MainActor final class Coordinator: NSObject, NSTextViewDelegate {
    weak var session: DocumentSession?
    var last: NSRange?
    var zoom = 0
    var visible: NSRange?
    var source = ""
    var loading = false
    func textViewDidChangeSelection(_ notification: Notification) {
      guard !loading, let session, session.isMessage, let view = notification.object as? NSTextView
      else { return }
      let value = (view.string as NSString).substring(with: view.selectedRange())
      let next = value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "" : value
      if next != session.selection { session.selection = next }
    }
    func textView(_ textView: NSTextView, clickedOnLink link: Any, at charIndex: Int) -> Bool {
      guard let url = link as? URL, let session, session.isMessage else { return true }
      if url.scheme == "xcn-person" {
        let item = session.item
        session.close()
        _ = session.model.openMention(url, item: item)
      } else if session.model.localMessageAddress(url) {
        session.close()
        session.model.followMessageAddress(url)
      } else if url.scheme == "https" || url.scheme == "http" {
        NSWorkspace.shared.open(url)
      }
      return true
    }
  }
  func makeCoordinator() -> Coordinator { Coordinator() }
  func makeNSView(context: Context) -> NSScrollView {
    let scroll = NSTextView.scrollableTextView()
    scroll.drawsBackground = false
    scroll.borderType = .noBorder
    scroll.hasHorizontalScroller = false
    scroll.automaticallyAdjustsContentInsets = false
    if let view = scroll.documentView as? NSTextView {
      view.isEditable = false
      view.isSelectable = true
      view.isRichText = false
      view.isAutomaticLinkDetectionEnabled = false
      view.drawsBackground = false
      view.textContainerInset = NSSize(width: 30, height: 12)
      view.textContainer?.widthTracksTextView = true
      view.layoutManager?.allowsNonContiguousLayout = true
      view.setAccessibilityLabel(session.isMessage ? "Текст сообщения" : "Текст документа")
      context.coordinator.session = session
      view.delegate = context.coordinator
    }
    return scroll
  }
  func updateNSView(_ scroll: NSScrollView, context: Context) {
    guard let view = scroll.documentView as? NSTextView else { return }
    let state = context.coordinator
    let visible = document.range(part, including: hit)
    let active: NSRange? = hit.flatMap {
      NSLocationInRange($0.location, visible)
        ? NSRange(location: $0.location - visible.location, length: $0.length) : nil
    }
    if state.visible != visible
      || (session.isMessage && !state.source.utf8.elementsEqual(document.text.utf8))
    {
      state.loading = true
      if let last = state.last {
        view.layoutManager?.removeTemporaryAttribute(.backgroundColor, forCharacterRange: last)
      }
      state.last = nil
      state.zoom = 0
      let para = NSMutableParagraphStyle()
      para.lineHeightMultiple = 1.32
      para.lineBreakMode = .byWordWrapping
      view.defaultParagraphStyle = para
      if session.isMessage {
        state.source = document.text
        let rich = NSAttributedString(session.model.messageText(session.item))
        view.textStorage?.setAttributedString(rich)
        view.textStorage?.addAttribute(.paragraphStyle, value: para, range: visible)
        view.linkTextAttributes = [
          .foregroundColor: NSColor(accent), .underlineStyle: NSUnderlineStyle.single.rawValue,
        ]
      } else {
        view.string = (document.text as NSString).substring(with: visible)
      }
      view.textColor = NSColor(Color.text)
      state.visible = visible
      view.setSelectedRange(NSRange(location: 0, length: 0))
      view.scroll(.zero)
      state.loading = false
    }
    let changed = state.zoom != zoom
    if changed {
      state.zoom = zoom
      view.font = NSFont.systemFont(ofSize: CGFloat(zoom))
    }
    if state.last != active || changed {
      if let last = state.last {
        view.layoutManager?.removeTemporaryAttribute(.backgroundColor, forCharacterRange: last)
      }
      state.last = active
      if let active {
        view.layoutManager?.addTemporaryAttribute(
          .backgroundColor, value: NSColor(accent).withAlphaComponent(0.35),
          forCharacterRange: active)
        view.scrollRangeToVisible(active)
      }
    }
  }
}
