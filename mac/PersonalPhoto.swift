import CryptoKit
import ImageIO
import SwiftUI
import UniformTypeIdentifiers

struct PhotoOptions: Codable {
  var visible = true
  var brightness = 65
  var blur = 0
  var position = 50
  var valid: Bool {
    (30...120).contains(brightness) && (0...18).contains(blur) && (0...100).contains(position)
  }
}

struct ChatPhoto {
  let room: String
  let image: CGImage
  var options: PhotoOptions
}

// These files are deliberately outside Space. Server backup, sync, saved
// themes and sent designs cannot include a photo chosen for a local chat.
private func photoKey(_ parts: [String]) -> String {
  SHA256.hash(data: Data(parts.joined(separator: "\u{0}").utf8)).map { String(format: "%02x", $0) }
    .joined()
}

private func loadPhoto(_ location: URL, room: String) -> ChatPhoto? {
  let picture = location.appendingPathComponent("photo.jpg")
  guard FileManager.default.fileExists(atPath: picture.path), let image = portraitSource(picture)
  else { return nil }
  let saved = (try? Data(contentsOf: location.appendingPathComponent("options.json"))).flatMap {
    try? JSONDecoder().decode(PhotoOptions.self, from: $0)
  }
  return ChatPhoto(
    room: room, image: image, options: saved.flatMap { $0.valid ? $0 : nil } ?? PhotoOptions())
}

private func preparePhoto(_ source: URL) throws -> (CGImage, Data) {
  let info = try source.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
  guard info.isRegularFile == true, let bytes = info.fileSize, bytes <= 20 * 1024 * 1024 else {
    throw Problem("Выберите фото до 20 МБ.")
  }
  guard
    let src = CGImageSourceCreateWithURL(
      source as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
    let raw = CGImageSourceGetType(src) as String?,
    [UTType.jpeg, .png, .heic, .heif, .webP].map(\.identifier).contains(raw),
    let properties = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
    let width = properties[kCGImagePropertyPixelWidth] as? Int,
    let height = properties[kCGImagePropertyPixelHeight] as? Int, width > 0, height > 0,
    width <= 64_000_000 / height,
    let image = CGImageSourceCreateThumbnailAtIndex(
      src, 0,
      [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 2048,
        kCGImageSourceShouldCacheImmediately: true,
      ] as CFDictionary)
  else { throw Problem("Фото не открылось. Подойдёт JPEG, HEIC, WebP или PNG до 64 мегапикселей.") }
  let result = NSMutableData()
  guard
    let output = CGImageDestinationCreateWithData(
      result, UTType.jpeg.identifier as CFString, 1, nil)
  else { throw Problem("Не удалось подготовить фотографию.") }
  CGImageDestinationAddImage(
    output, image,
    [
      kCGImageDestinationLossyCompressionQuality: 0.86,
      kCGImageDestinationBackgroundColor: CGColor(gray: 0.10, alpha: 1),
    ] as CFDictionary)
  guard CGImageDestinationFinalize(output),
    let converted = CGImageSourceCreateWithData(result, nil),
    let decoded = CGImageSourceCreateImageAtIndex(
      converted, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary)
  else { throw Problem("Не удалось подготовить фотографию.") }
  return (decoded, result as Data)
}

extension Model {
  var wallDirectory: URL {
    let scope = photoKey([workspaceID, me, hosting ? "host" : state.s("device")])
    return home.appendingPathComponent("Wallpapers", isDirectory: true).appendingPathComponent(
      scope, isDirectory: true)
  }
  func photoFolder(_ room: String) -> URL {
    wallDirectory.appendingPathComponent(photoKey([room]), isDirectory: true)
  }
  var shownPhoto: ChatPhoto? {
    guard let localPhoto, localPhoto.room == room, localPhoto.options.visible, !saved else {
      return nil
    }
    return localPhoto
  }
  var readingSurface: Bool { shownPhoto != nil || activeDesign.readingSurface }

  func openPhoto() {
    photoRequest = UUID()
    localPhoto = nil
    loadingPhoto = false
    guard !room.isEmpty, !saved, !me.isEmpty, !current.isEmpty else { return }
    let id = room
    let request = photoRequest
    let location = photoFolder(room)
    Task {
      let photo = await Task.detached(priority: .utility) { loadPhoto(location, room: id) }.value
      guard let photo, photoRequest == request, room == id, photoFolder(id) == location,
        !current.isEmpty
      else { return }
      localPhoto = photo
    }
  }
  func choosePhoto() {
    let pick = NSOpenPanel()
    pick.allowedContentTypes = [.jpeg, .png, .heic, .heif, .webP]
    pick.canChooseDirectories = false
    pick.allowsMultipleSelection = false
    pick.prompt = "Установить фон"
    let roomID = room
    guard pick.runModal() == .OK, let url = pick.url, room == roomID else { return }
    Task {
      do { try await usePhoto(url) } catch is CancellationError {} catch { hint(describe(error)) }
    }
  }

  func usePhoto(_ url: URL) async throws {
    guard !room.isEmpty, !saved, !current.isEmpty else { throw CancellationError() }
    let id = room
    let key = UUID()
    let location = photoFolder(room)
    photoRequest = key
    loadingPhoto = true
    defer { if photoRequest == key { loadingPhoto = false } }
    let result = await Task.detached(priority: .userInitiated) { try preparePhoto(url) }.result
    try Task.checkCancellation()
    guard photoRequest == key, room == id, photoFolder(id) == location, !current.isEmpty else {
      throw CancellationError()
    }
    let (image, data) = try result.get()
    try FileManager.default.createDirectory(
      at: location, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    try data.write(to: location.appendingPathComponent("photo.jpg"), options: .atomic)
    try? FileManager.default.removeItem(at: location.appendingPathComponent("options.json"))
    localPhoto = ChatPhoto(room: id, image: image, options: PhotoOptions())
  }
  func adjustPhoto(_ change: (inout PhotoOptions) -> Void, persist: Bool = true) {
    guard var photo = localPhoto, photo.room == room else { return }
    change(&photo.options)
    guard photo.options.valid else { return }
    localPhoto = photo
    if persist {
      do {
        let data = try JSONEncoder().encode(photo.options)
        try data.write(
          to: photoFolder(room).appendingPathComponent("options.json"), options: .atomic)
      } catch { hint("Фон изменён до закрытия чата. Не удалось сохранить настройки.") }
    }
  }
  func hidePhoto() {
    if shownPhoto != nil { adjustPhoto { $0.visible = false } }
  }
  func clearPhoto(_ id: String) {
    guard !id.isEmpty else { return }
    if id == room {
      localPhoto = nil
      photoRequest = UUID()
      loadingPhoto = false
    }
    let path = photoFolder(id)
    guard FileManager.default.fileExists(atPath: path.path) else { return }
    do { try FileManager.default.removeItem(at: path) } catch {
      hint("Не удалось убрать фото с устройства.")
    }
  }
  func clearUserPhotos() {
    photoRequest = UUID()
    localPhoto = nil
    loadingPhoto = false
    if !me.isEmpty { try? FileManager.default.removeItem(at: wallDirectory) }
  }
}

struct PrivatePhotoLayer: View {
  let photo: ChatPhoto
  @Environment(\.colorScheme) private var scheme
  var body: some View {
    GeometryReader { proxy in
      let o = photo.options
      let size = proxy.size
      let blur = CGFloat(o.blur)
      let w = CGFloat(photo.image.width)
      let h = CGFloat(photo.image.height)
      let scale = max((size.width + 4 * blur) / w, (size.height + 4 * blur) / h)
      let t = CGFloat(o.position) / 100
      let width = w * scale
      let height = h * scale
      Image(decorative: photo.image, scale: 1).resizable().interpolation(.high)
        .frame(width: width, height: height)
        .blur(radius: blur)
        .brightness(Double(o.brightness - 100) / 200)
        .offset(
          x: (size.width + 4 * blur - width) * t - 2 * blur,
          y: (size.height + 4 * blur - height) * t - 2 * blur
        )
        .frame(width: size.width, height: size.height, alignment: .topLeading)
        .clipped()
        .overlay(scheme == .dark ? Color.black.opacity(0.16) : Color.white.opacity(0.23))
    }.allowsHitTesting(false).accessibilityHidden(true)
  }
}

struct ChatPhotoControls: View {
  @EnvironmentObject var m: Model
  @State private var confirming = false
  @State private var dragging = false
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 9) {
        Button {
          m.choosePhoto()
        } label: {
          if let photo = m.localPhoto {
            Image(decorative: photo.image, scale: 1).resizable().scaledToFill().frame(
              width: 33, height: 24
            ).clipShape(RoundedRectangle(cornerRadius: 5))
          } else {
            Image(systemName: "photo.badge.plus")
          }
          Text(
            m.loadingPhoto
              ? "Обработка…" : m.localPhoto == nil ? "Выбрать своё фото" : "Сменить фото")
        }.foregroundStyle(m.accent)
        Spacer()
        if let photo = m.localPhoto {
          Icon(
            photo.options.visible ? "eye" : "eye.slash",
            photo.options.visible ? "Скрыть фото" : "Вернуть фото"
          ) { m.adjustPhoto { $0.visible.toggle() } }
          Icon("trash", "Убрать фото с устройства") { confirming = true }.foregroundStyle(
            Color.danger)
        }
      }.fontWeight(.medium).buttonStyle(.plain).disabled(m.loadingPhoto)
      if let photo = m.localPhoto {
        if confirming {
          Text("Убрать фон этого чата? Оригинал сохранится.")
          HStack {
            Spacer()
            Button("Отмена") { confirming = false }
            Button("Убрать фон", role: .destructive) {
              m.clearPhoto(photo.room)
              confirming = false
            }.foregroundStyle(Color.danger)
          }
        } else if photo.options.visible {
          control("Яркость фото", \.brightness, 30...120, "%")
          control("Размытие", \.blur, 0...18, "")
          control("Положение кадра", \.position, 0...100, "%")
          Button("Сбросить параметры фото") { m.adjustPhoto { $0 = PhotoOptions() } }
            .foregroundStyle(m.accent).frame(maxWidth: .infinity)
        } else {
          Button("Показать фото в чате") { m.adjustPhoto { $0.visible = true } }.foregroundStyle(
            m.accent)
        }
        Label("Только на этом Mac. Фото не передаётся вместе с темой.", systemImage: "lock").font(
          .system(size: 12)
        ).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true)
      }
    }.font(.system(size: 13)).buttonStyle(.plain)
  }
  private func control(
    _ label: String, _ path: WritableKeyPath<PhotoOptions, Int>, _ range: ClosedRange<Double>,
    _ unit: String
  ) -> some View {
    let binding = Binding<Double>(
      get: { Double(m.localPhoto?.options[keyPath: path] ?? Int(range.lowerBound)) },
      set: { v in m.adjustPhoto({ $0[keyPath: path] = Int(v) }, persist: !dragging) })
    return HStack {
      Text(label).frame(width: 128, alignment: .leading)
      Slider(
        value: binding, in: range, step: 1,
        onEditingChanged: { active in
          dragging = active
          if !active { m.adjustPhoto { _ in } } }
      ).accessibilityLabel(label)
      Text(String(Int(binding.wrappedValue)) + unit).monospacedDigit().frame(
        width: 42, alignment: .trailing)
    }
  }
}
