import AppKit
import CoreImage
import ImageIO
import SwiftUI
import UniformTypeIdentifiers

struct JoinAddress: Equatable {
  let link: URL
  let base: String
  let suggestedNick: String
  var existing: Bool { link.fragment == "link" || !suggestedNick.isEmpty || isMessage }

  static func validNickname(_ text: String) -> Bool {
    text.range(of: #"\A[\p{L}0-9_.-]{2,32}\z"#, options: .regularExpression) != nil
  }

  static func personal(_ base: String, nick: String = "") -> String {
    let plain = base + "/#link"
    guard validNickname(nick),
      let encoded = nick.addingPercentEncoding(withAllowedCharacters:
        CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.-"))
    else { return plain }
    return plain + "/" + encoded
  }
  var isMessage: Bool { link.fragment?.hasPrefix("m/") == true }

  static func messageReference(_ hash: String) -> (String, Int)? {
    let parts = hash.split(separator: "/", omittingEmptySubsequences: false)
    guard parts.count == 3, parts[0] == "m", UUID(uuidString: String(parts[1])) != nil,
      let seq = Int(parts[2]), String(seq) == parts[2], seq > 0, seq <= 9_007_199_254_740_991
    else { return nil }
    return (String(parts[1]), seq)
  }

  init?(_ text: String, fromCode: Bool = false) {
    let raw = text.trimmingCharacters(in: .whitespacesAndNewlines)
    let full = raw.contains("://")
    guard !raw.isEmpty, raw.utf8.count <= 1024, full || !fromCode,
      !raw.contains(where: \.isWhitespace), !raw.contains("\\"),
      var parts = URLComponents(string: full ? raw : "http://" + raw),
      let scheme = parts.scheme?.lowercased(), scheme == "https" || scheme == "http",
      let host = parts.host, !host.isEmpty, !host.contains(":"),
      parts.user == nil, parts.password == nil, parts.query == nil,
      parts.percentEncodedPath.isEmpty || parts.percentEncodedPath == "/",
      let url = parts.url else { return nil }
    let target = parts.fragment ?? ""
    // A suggested nickname is local form text, never a credential.
    if let fragment = parts.percentEncodedFragment, fragment.hasPrefix("link/") {
      guard let hint = String(fragment.dropFirst(5)).removingPercentEncoding, Self.validNickname(hint)
      else { return nil }
      suggestedNick = hint
    } else {
      guard target.isEmpty || target == "link" || Self.messageReference(target) != nil else {
        return nil
      }
      suggestedNick = ""
    }
    let port = parts.port ?? (target.hasPrefix("m/") ? (scheme == "https" ? 443 : 80) : 8787)
    guard (1...65535).contains(port) else { return nil }
    parts.scheme = scheme
    parts.port = port
    parts.path = ""
    parts.fragment = nil
    guard let origin = parts.url?.absoluteString else { return nil }
    link = url
    base = origin
  }
}

// Decode locally. Opening an image only fills the field, leaving the
// network request to a separate, explicit action.
enum InvitationImage {
  static func decode(_ url: URL) throws -> String {
    let size = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
    guard size.isRegularFile == true, let length = size.fileSize, length > 0,
      length <= 20 * 1024 * 1024 else { throw Problem("Выберите изображение до 20 МБ") }
    guard let image = CGImageSourceCreateWithURL(url as CFURL, nil),
      let raster = CGImageSourceCreateThumbnailAtIndex(image, 0, [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 2560,
      ] as CFDictionary)
    else { throw Problem("Не удалось открыть изображение") }
    let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil)
    let found = detector?.features(in: CIImage(cgImage: raster)) ?? []
    let candidates = Set(found.compactMap { ($0 as? CIQRCodeFeature)?.messageString })
    guard candidates.count <= 1 else { throw Problem("Оставьте на снимке один QR-код") }
    guard let code = candidates.first, let parsed = JoinAddress(code, fromCode: true) else {
      throw Problem("На снимке нет QR-кода со ссылкой на пространство")
    }
    return parsed.link.absoluteString
  }
}

struct NearbySpaces: View {
  @EnvironmentObject private var m: Model
  @State private var address = ""
  @State private var reading: Task<Void, Never>?
  @State private var error = ""
  @State private var fromImage = false
  @FocusState private var focused: Bool
  let compact: Bool
  let connect: (String, String?) -> Void

  private var waiting: Bool { m.discovering || reading != nil }
  private var blank: Bool { address.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

  var body: some View {
    VStack(spacing: compact ? 11 : 17) {
      Text("Подключиться").font(.system(size: compact ? 24 : 28, weight: .bold))
      Text("Выберите пространство в локальной сети или укажите адрес с экрана организатора.")
        .font(.system(size: 14)).foregroundStyle(Color.muted)
        .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
      nearby
      VStack(alignment: .leading, spacing: 8) {
        HStack(spacing: 10) {
          Image(systemName: "link").foregroundStyle(Color.muted)
          TextField("Адрес или ссылка", text: Binding(
            get: { address }, set: { value in
              fromImage = false
              error = ""
              address = value
            }
          )).textFieldStyle(.plain).focused($focused).onSubmit { submit() }
            .accessibilityLabel("Адрес или ссылка")
          if !address.isEmpty {
            Button {
              address = ""
              fromImage = false
              error = ""
              focused = true
            } label: {
              Image(systemName: "xmark.circle.fill").foregroundStyle(Color.muted)
            }.help("Очистить адрес").accessibilityLabel("Очистить адрес")
          }
        }.padding(.horizontal, 14).frame(height: 46)
          .background(Color.surface, in: RoundedRectangle(cornerRadius: 13))
          .overlay(RoundedRectangle(cornerRadius: 13).stroke(
            !error.isEmpty ? Color.danger : focused ? m.accent : .clear, lineWidth: 1.4))
        if !error.isEmpty {
          Text(error).font(.callout).foregroundStyle(Color.danger)
            .fixedSize(horizontal: false, vertical: true)
        } else if fromImage {
          Label("Сверьте адрес и нажмите «Продолжить»", systemImage: "checkmark.circle.fill")
            .font(.callout).foregroundStyle(m.accent)
        }
      }
      Big(m.discovering ? "Проверяем адрес…" : "Продолжить") { submit() }
      Button { chooseImage() } label: {
        Label(reading == nil ? "Открыть QR-код из файла" : "Распознаём код…", systemImage: "qrcode.viewfinder")
          .font(.system(size: 14, weight: .semibold)).foregroundStyle(m.accent)
          .padding(.vertical, 4).contentShape(Rectangle())
      }.keyboardShortcut("o", modifiers: .command)
        .help("Выбрать снимок с QR-кодом приглашения  ⌘O")
    }.disabled(waiting)
      .onAppear {
        m.bonjour.browse()
        focused = true
      }
      .onDisappear {
        reading?.cancel()
        m.bonjour.stopBrowsing()
      }
  }

  private var nearby: some View {
    let service = m.bonjour
    let names = service.entries.keys.sorted { $0.localizedStandardCompare($1) == .orderedAscending }
    return VStack(spacing: 1) {
      HStack(spacing: 10) {
        Image(systemName: "network").foregroundStyle(Color.muted)
        Text(names.isEmpty ? (service.unavailable ? "Поиск в сети недоступен" : "Ищем в этой сети…") : "В этой сети")
          .foregroundStyle(Color.muted).font(.callout)
        Spacer()
        Icon("arrow.clockwise", "Повторить поиск") { m.bonjour.browse() }
      }.padding(.leading, 14).padding(.trailing, 6).frame(height: 42)
      if !names.isEmpty {
        ScrollView {
          LazyVStack(spacing: 0) {
            ForEach(names, id: \.self) { name in
              if let url = service.entries[name] {
                NearbySpace(name: name, address: url) {
                  connect(url, service.nodes[name])
                }
              }
            }
          }
        }.frame(height: 59 * CGFloat(min(compact ? 2 : 3, names.count)))
      }
    }.background(Color.surface.opacity(0.64), in: RoundedRectangle(cornerRadius: 14))
  }

  private func submit() {
    guard !waiting else { return }
    if blank {
      error = "Введите адрес или выберите пространство в списке"
      focused = true
      return
    }
    guard JoinAddress(address) != nil else {
      error = "Проверьте адрес. Например, 192.168.1.20:8787"
      return
    }
    error = ""
    connect(address, nil)
  }

  private func chooseImage() {
    let panel = NSOpenPanel()
    panel.allowedContentTypes = [.png, .jpeg, .heic, .heif, .webP, .tiff]
    panel.title = "Снимок с QR-кодом"
    panel.prompt = "Прочитать код"
    panel.allowsMultipleSelection = false
    guard panel.runModal() == .OK, let url = panel.url else { return }
    error = ""
    reading = Task { @MainActor in
      defer { if !Task.isCancelled { reading = nil } }
      do {
        let link = try await Task.detached(priority: .userInitiated) { try InvitationImage.decode(url) }.value
        guard !Task.isCancelled, m.page == "join" else { return }
        address = link
        fromImage = true
        focused = false
      } catch {
        if !Task.isCancelled { self.error = error.localizedDescription }
      }
    }
  }
}

private struct NearbySpace: View {
  let name: String
  let address: String
  let action: () -> Void
  @State private var hovering = false

  var body: some View {
    Button(action: action) {
      HStack(spacing: 11) {
        Image(systemName: "desktopcomputer").font(.system(size: 14, weight: .medium))
          .foregroundStyle(Color.muted).frame(width: 33, height: 33)
          .background(Color.selected, in: Circle())
        VStack(alignment: .leading, spacing: 2) {
          Text(name).font(.system(size: 15, weight: .semibold))
          Text(address).font(.system(size: 12)).foregroundStyle(Color.muted)
        }.lineLimit(1)
        Spacer(minLength: 6)
        Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(Color.muted)
      }.padding(.horizontal, 13).frame(height: 59)
        .background(Color.selected.opacity(hovering ? 0.62 : 0), in: RoundedRectangle(cornerRadius: 12))
        .contentShape(Rectangle())
    }.onHover { hovering = $0 }.help(address)
  }
}
