import AppKit
import Combine
import ImageIO
import SwiftUI

@MainActor private enum MediaImages {
  static let previews: NSCache<NSString, NSImage> = {
    let cache = NSCache<NSString, NSImage>()
    cache.totalCostLimit = 64 * 1024 * 1024
    cache.countLimit = 90
    return cache
  }()
  static func key(_ item: Obj, model: Model) -> NSString {
    (model.base + "/" + model.me + "/" + item.s("file")) as NSString
  }
  static func cached(_ item: Obj, model: Model) -> NSImage? {
    previews.object(forKey: key(item, model: model))
  }
  static func decode(_ data: Data, limit: Int) async throws -> NSImage {
    let cg = await Task.detached(priority: .userInitiated) { () -> CGImage? in
      guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
      let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceShouldCacheImmediately: true,
        kCGImageSourceThumbnailMaxPixelSize: limit,
      ]
      return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    }.value
    try Task.checkCancellation()
    guard let cg else { throw Problem("Не удалось открыть изображение") }
    return NSImage(cgImage: cg, size: NSSize(width: cg.width, height: cg.height))
  }
  static func preview(_ item: Obj, model: Model) async throws -> NSImage {
    let id = key(item, model: model)
    if let image = previews.object(forKey: id) { return image }
    let data = try await model.file(item, true, thumbnail: true)
    try Task.checkCancellation()
    let image = try await decode(data, limit: 880)
    previews.setObject(image, forKey: id, cost: Int(image.size.width * image.size.height * 4))
    return image
  }
}

struct MediaThumbnail: View {
  let item: Obj
  var body: some View { MediaPreview(item: item, tile: true) }
}

struct MediaPreview: View {
  @EnvironmentObject private var m: Model
  @State private var preview: NSImage?
  @State private var failed = false
  let item: Obj
  var tile = false

  var body: some View {
    ZStack(alignment: .bottomTrailing) {
      Button {
        m.openMediaPhoto(item)
      } label: {
        if tile {
          Rectangle().fill(Color.surface).overlay { image }.clipped()
        } else {
          image
        }
      }.buttonStyle(.plain).help("Открыть фото").accessibilityLabel("Открыть " + item.s("filename"))
      if !tile {
        Button {
          m.download(item)
        } label: {
          Image(systemName: "arrow.down.to.line").font(.system(size: 13, weight: .semibold))
            .foregroundStyle(.white).frame(width: 30, height: 30)
            .background(.black.opacity(0.48), in: Circle()).contentShape(Circle())
        }.buttonStyle(.plain).padding(8).help("Сохранить оригинал").accessibilityLabel(
          "Сохранить оригинал")
      }
    }.clipShape(RoundedRectangle(cornerRadius: tile ? 9 : 14))
      .task(id: item.s("file")) {
        failed = false
        preview = MediaImages.cached(item, model: m)
        if preview == nil {
          do { preview = try await MediaImages.preview(item, model: m) } catch {
            if !Task.isCancelled { failed = true }
          }
        }
      }
  }

  @ViewBuilder private var image: some View {
    if let preview {
      if tile {
        Image(nsImage: preview).resizable().scaledToFill()
      } else {
        Image(nsImage: preview).resizable().scaledToFit().frame(maxWidth: 420, maxHeight: 304)
      }
    } else {
      ZStack {
        Color.surface
        if failed {
          VStack(spacing: 7) {
            Image(systemName: "photo.badge.exclamationmark")
            if !tile { Text("Открыть оригинал").font(.system(size: 12)) }
          }.foregroundStyle(Color.muted)
        } else {
          ProgressView().controlSize(.small)
        }
      }.frame(width: tile ? nil : 215, height: tile ? nil : 140)
    }
  }
}

extension Model {
  func openMediaPhoto(_ item: Obj) {
    PhotoSession.current?.close()
    let session = PhotoSession(item: item, model: self)
    PhotoSession.current = session
    session.open()
  }

  func resetMedia() {
    MediaAudio.shared.stop()
    PhotoSession.current?.close()
    DocumentSession.current?.close()
    MediaImages.previews.removeAllObjects()
  }
}

private final class PhotoPanel: NSPanel {
  override var canBecomeKey: Bool { true }
  var handle: ((NSEvent) -> Bool)?
  override func sendEvent(_ event: NSEvent) {
    if event.type == .keyDown, attachedSheet == nil, handle?(event) == true { return }
    super.sendEvent(event)
  }
}

@MainActor private final class PhotoSession: ObservableObject {
  static var current: PhotoSession?
  let model: Model
  private let room: String
  private var panel: PhotoPanel?
  private var watch: AnyCancellable?
  private var pages: Task<Void, Never>?
  private var original: Data?
  private var before = 0
  @Published private(set) var photos: [Obj]
  @Published private(set) var item: Obj
  @Published private(set) var image: NSImage?
  @Published private(set) var loading = true
  @Published private(set) var hasOlder = true
  @Published private(set) var loadingPages = false
  @Published private(set) var issue = ""
  @Published private(set) var retry = 0
  @Published private(set) var scale: CGFloat = 1
  @Published private(set) var pan = CGSize.zero
  @Published var notice = ""
  @Published var canvas = CGSize.zero

  init(item: Obj, model: Model) {
    self.model = model
    self.item = item
    room = item.s("room").isEmpty ? model.room : item.s("room")
    var local = model.history(room).filter { $0.s("mime").hasPrefix("image/") }
    if !local.contains(where: { $0.seq == item.seq }) { local.append(item) }
    photos = local.sorted { $0.seq < $1.seq }
    image = MediaImages.cached(item, model: model)
  }

  var index: Int { photos.firstIndex { $0.seq == item.seq } ?? 0 }
  var stage: CGSize {
    guard let image, image.size.width > 0 && image.size.height > 0 else { return .zero }
    let fit = min(
      max(1, canvas.width - 112) / image.size.width,
      max(1, canvas.height - 176) / image.size.height, 1)
    return CGSize(width: image.size.width * fit * scale, height: image.size.height * fit * scale)
  }

  func open() {
    guard let screen = NSApp.keyWindow?.screen ?? NSScreen.main else {
      close()
      return
    }
    let window = PhotoPanel(
      contentRect: screen.frame, styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.backgroundColor = .black
    window.hasShadow = false
    window.level = .statusBar
    window.collectionBehavior = [.fullScreenAuxiliary, .moveToActiveSpace]
    window.hidesOnDeactivate = true
    window.handle = { [weak self] event in self?.key(event) ?? false }
    let view = NSHostingView(rootView: PhotoViewer(session: self))
    view.sizingOptions = []
    window.contentView = view
    window.setFrame(screen.frame, display: true)
    panel = window
    window.makeKeyAndOrderFront(nil)
    watch = model.watchMedia(item) { [weak self] in self?.close() }
    fetchNeighbors()
  }

  func close() {
    watch = nil
    pages?.cancel()
    pages = nil
    panel?.contentView = nil
    panel?.close()
    panel = nil
    if PhotoSession.current === self { PhotoSession.current = nil }
  }

  private func key(_ event: NSEvent) -> Bool {
    if event.modifierFlags.contains(.command) {
      switch event.keyCode {
      case 1: save()
      case 13: close()
      case 24, 69: zoom(1.4)
      case 27, 78: zoom(1 / 1.4)
      case 29, 82: reset()
      default: return false
      }
      return true
    }
    switch event.keyCode {
    case 53: close()
    case 123: move(-1)
    case 124: move(1)
    case 24, 69: zoom(1.4)
    case 27, 78: zoom(1 / 1.4)
    case 29, 82: reset()
    default: return false
    }
    return true
  }

  func move(_ direction: Int) {
    let next = index + direction
    guard photos.indices.contains(next) else {
      if direction < 0 { fetchNeighbors() }
      return
    }
    item = photos[next]
    watch = model.watchMedia(item) { [weak self] in self?.close() }
    image = MediaImages.cached(item, model: model)
    original = nil
    loading = true
    issue = ""
    notice = ""
    reset()
    if next < 6 { fetchNeighbors() }
  }

  // Keep the selected photo by sequence number while older pages are inserted.
  func fetchNeighbors() {
    guard !loadingPages && hasOlder else { return }
    loadingPages = true
    pages = Task {
      defer { loadingPages = false }
      do {
        repeat {
          var args: Obj = ["room": room, "filter": "photo"]
          if before > 0 { args["before"] = before }
          let result = try await model.api("media", args)
          guard !Task.isCancelled else { return }
          let page = result.list("messages")
          let oldest = page.last?.seq ?? 0
          hasOlder = page.count == 100 && oldest > 0 && (before == 0 || oldest < before)
          before = oldest
          var combined = Dictionary(uniqueKeysWithValues: photos.map { ($0.seq, $0) })
          for photo in page where !photo.b("deleted") { combined[photo.seq] = photo }
          photos = combined.values.sorted { $0.seq < $1.seq }
        } while hasOlder && (index < 6 || before >= item.seq)
      } catch {
        if !Task.isCancelled { notice = "Не удалось загрузить другие фото" }
      }
    }
  }

  func load() async {
    let target = item
    loading = true
    issue = ""
    do {
      let data = try await model.file(target, false)
      try Task.checkCancellation()
      let decoded = try await MediaImages.decode(data, limit: 6144)
      guard !Task.isCancelled, item.seq == target.seq else { return }
      original = data
      image = decoded
    } catch {
      guard !Task.isCancelled, item.seq == target.seq else { return }
      issue = "Не удалось открыть оригинал"
    }
    loading = false
  }
  func reload() { retry += 1 }

  func save() {
    guard let panel, panel.attachedSheet == nil else { return }
    let target = item
    let data = original
    let saver = NSSavePanel()
    saver.level = panel.level
    saver.nameFieldStringValue = target.s("filename")
    saver.beginSheetModal(for: panel) { [weak self] response in
      guard let self, response == .OK, let url = saver.url else { return }
      Task {
        do {
          let bytes: Data
          if let data { bytes = data } else { bytes = try await self.model.file(target, false) }
          try await Task.detached(priority: .utility) {
            try bytes.write(to: url, options: .atomic)
          }.value
          self.notice = "Оригинал сохранён"
        } catch {
          self.notice = "Не удалось сохранить оригинал"
        }
      }
    }
  }

  func reset() {
    scale = 1
    pan = .zero
  }
  func zoom(_ factor: CGFloat, anchor: UnitPoint = .center) {
    let previous = scale
    scale = min(12, max(1, previous * factor))
    let ratio = scale / previous
    let x = (anchor.x - 0.5) * canvas.width
    let y = (anchor.y - 0.5) * canvas.height
    offset(CGSize(width: x + (pan.width - x) * ratio, height: y + (pan.height - y) * ratio))
  }
  func offset(_ proposed: CGSize) {
    let x = max(0, (stage.width - canvas.width) / 2)
    let y = max(0, (stage.height - canvas.height) / 2)
    pan = CGSize(width: min(x, max(-x, proposed.width)), height: min(y, max(-y, proposed.height)))
  }
}

private struct PhotoViewer: View {
  @ObservedObject var session: PhotoSession
  @State private var start: CGSize?
  @State private var lastMagnification: CGFloat = 1

  var body: some View {
    GeometryReader { proxy in
      ZStack {
        Color.black
        photo(proxy.size)
        HStack {
          control("chevron.left", "Предыдущее фото  ←") { session.move(-1) }
            .disabled(session.index == 0 && (!session.hasOlder || session.loadingPages))
          Spacer()
          control("chevron.right", "Следующее фото  →") { session.move(1) }
            .disabled(session.index + 1 == session.photos.count)
        }.padding(.horizontal, 18)
        VStack(spacing: 12) {
          header
          Spacer()
          if session.loading {
            ProgressView().controlSize(.small).padding(9).background(
              .black.opacity(0.62), in: Circle())
          } else if !session.issue.isEmpty {
            Button {
              session.reload()
            } label: {
              Label(session.issue + " · Повторить", systemImage: "arrow.clockwise").padding(12)
                .background(.black.opacity(0.8), in: Capsule())
            }
          }
          if !session.notice.isEmpty {
            Text(session.notice).font(.system(size: 13)).padding(10).background(
              .black.opacity(0.8), in: Capsule())
          }
          zoomControls
        }.padding(.horizontal, 24).padding(.top, 30).padding(.bottom, 24)
      }.onAppear { session.canvas = proxy.size }
        .onChange(of: proxy.size) { _, size in
          session.canvas = size
          session.reset()
        }
    }.ignoresSafeArea().buttonStyle(.plain).foregroundStyle(.white)
      .environment(\.colorScheme, .dark)
      .task(id: "\(session.item.seq)-\(session.retry)") { await session.load() }
      .task(id: session.notice) {
        guard !session.notice.isEmpty else { return }
        try? await Task.sleep(for: .seconds(3))
        if !Task.isCancelled { session.notice = "" }
      }
  }

  private func photo(_ size: CGSize) -> some View {
    ZStack {
      Color.black
      if let image = session.image {
        Image(nsImage: image).resizable().interpolation(.high)
          .frame(width: session.stage.width, height: session.stage.height)
          .offset(session.pan)
      }
    }
    .frame(width: size.width, height: size.height).clipped().contentShape(Rectangle())
    .onTapGesture(count: 2) { if session.scale > 1 { session.reset() } else { session.zoom(2.5) } }
    .gesture(
      DragGesture(minimumDistance: 2).onChanged { value in
        if start == nil { start = session.pan }
        let origin = start ?? .zero
        session.offset(
          CGSize(
            width: origin.width + value.translation.width,
            height: origin.height + value.translation.height))
      }.onEnded { _ in start = nil }
    )
    .simultaneousGesture(
      MagnifyGesture().onChanged { value in
        session.zoom(value.magnification / lastMagnification, anchor: value.startAnchor)
        lastMagnification = value.magnification
      }.onEnded { _ in lastMagnification = 1 })
  }

  private var header: some View {
    HStack(spacing: 10) {
      VStack(alignment: .leading, spacing: 4) {
        Text(session.item.s("filename")).lineLimit(1).truncationMode(.middle).font(
          .system(size: 14, weight: .semibold))
        HStack(spacing: 6) {
          Text(session.hasOlder ? "Фото" : "\(session.index + 1) из \(session.photos.count)")
          Text("·")
          Text(
            ByteCountFormatter.string(
              fromByteCount: Int64(session.item.i("size")), countStyle: .file))
        }.font(.system(size: 12)).foregroundStyle(.white.opacity(0.68))
      }.padding(.horizontal, 14).padding(.vertical, 9)
        .background(.black.opacity(0.6), in: RoundedRectangle(cornerRadius: 16))
      Spacer()
      control("arrow.down.to.line", "Сохранить оригинал  ⌘S") { session.save() }
      control("xmark", "Закрыть  Esc") { session.close() }
    }
  }

  private var zoomControls: some View {
    HStack(spacing: 5) {
      control("minus.magnifyingglass", "Уменьшить  −") { session.zoom(1 / 1.4) }
        .disabled(session.scale <= 1)
      Button {
        session.reset()
      } label: {
        Text("\(Int((session.scale * 100).rounded())) %").font(.system(size: 13, weight: .semibold))
          .monospacedDigit().frame(width: 66, height: 36).contentShape(Rectangle())
      }.help("По размеру окна  0")
      control("plus.magnifyingglass", "Увеличить  +") { session.zoom(1.4) }
        .disabled(session.scale >= 12)
    }.padding(5).background(.ultraThinMaterial, in: Capsule()).environment(\.colorScheme, .dark)
  }

  private func control(_ symbol: String, _ label: String, action: @escaping () -> Void) -> some View
  {
    Button(action: action) {
      Image(systemName: symbol).font(.system(size: 16, weight: .semibold))
        .frame(width: 40, height: 40).background(.black.opacity(0.62), in: Circle())
        .contentShape(Circle())
    }.accessibilityLabel(label).help(label)
  }
}
