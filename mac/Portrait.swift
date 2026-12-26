import ImageIO
import SwiftUI
import UniformTypeIdentifiers

struct PortraitDraft {
  let image: CGImage
  let original: String
  var existing = false
  let id = UUID()
  var initial: PortraitPose {
    let w = CGFloat(image.width)
    let h = CGFloat(image.height)
    return PortraitPose(fit: max(w, h) > 2.2 * min(w, h))
  }
}

private let photoPalette: [(name: String, code: String)] = [
  ("Графитовый фон", "25252C"), ("Белый фон", "FFFFFF"), ("Мятный фон", "BAECD9"),
  ("Голубой фон", "B3D7FB"), ("Розовый фон", "FFCECB"),
]

func portraitSource(_ url: URL) -> CGImage? {
  guard
    let src = CGImageSourceCreateWithURL(
      url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary)
  else { return nil }
  let options: [CFString: Any] = [
    kCGImageSourceCreateThumbnailFromImageAlways: true,
    kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 2560,
    kCGImageSourceShouldCacheImmediately: true,
  ]
  return CGImageSourceCreateThumbnailAtIndex(src, 0, options as CFDictionary)
}

struct PortraitPose {
  var x: CGFloat = 0
  var y: CGFloat = 0
  var fit = false
  var zoom: CGFloat = 1
  var angle = 0
  var background = 0
  func dimensions(_ image: CGImage) -> CGSize {
    let w = CGFloat(image.width)
    let h = CGFloat(image.height)
    let ratio = zoom * (fit ? 0.96 / hypot(w, h) : 1 / min(w, h))
    return CGSize(width: w * ratio, height: h * ratio)
  }
  mutating func constrain(_ image: CGImage) {
    let size = dimensions(image)
    let rangeX = max(0, ((angle % 2 == 0 ? size.width : size.height) - 1) / 2)
    let rangeY = max(0, ((angle % 2 == 0 ? size.height : size.width) - 1) / 2)
    x = min(max(x, -rangeX), rangeX)
    y = min(max(y, -rangeY), rangeY)
  }
  mutating func scale(_ value: CGFloat, _ image: CGImage) {
    let newZoom = max(1, min(4, value))
    x *= newZoom / zoom
    y *= newZoom / zoom
    zoom = newZoom
    constrain(image)
  }
  mutating func rotate() {
    let px = x
    x = -y
    y = px
    angle = (angle + 1) % 4
  }
  mutating func layout(_ whole: Bool) {
    fit = whole
    zoom = 1
    x = 0
    y = 0
  }
  // State uses top-left normalised UI coordinates. The bitmap context's
  // y-axis points upward, so invert the translation and turn here only.
  func render(_ image: CGImage, side: Int) throws -> CGImage {
    guard let srgb = CGColorSpace(name: CGColorSpace.sRGB),
      let ctx = CGContext(
        data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0, space: srgb,
        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
    else {
      throw Problem("Не удалось подготовить фото")
    }
    let color = Int(photoPalette[background].code, radix: 16) ?? 0
    ctx.setFillColor(
      red: CGFloat((color >> 16) & 255) / 255, green: CGFloat((color >> 8) & 255) / 255,
      blue: CGFloat(color & 255) / 255, alpha: 1)
    let length = CGFloat(side)
    ctx.fill(CGRect(x: 0, y: 0, width: length, height: length))
    ctx.translateBy(x: length * (0.5 + x), y: length * (0.5 - y))
    ctx.rotate(by: -CGFloat(angle) * CGFloat.pi / 2)
    ctx.interpolationQuality = .high
    let size = dimensions(image)
    let w = size.width * length
    let h = size.height * length
    ctx.draw(image, in: CGRect(x: -w / 2, y: -h / 2, width: w, height: h))
    guard let result = ctx.makeImage() else { throw Problem("Не удалось подготовить фото") }
    return result
  }
  func jpeg(_ image: CGImage) throws -> String {
    for side in [384, 256] {
      let rep = NSBitmapImageRep(cgImage: try render(image, side: side))
      for quality in [0.86, 0.74, 0.58] {
        if let data = rep.representation(using: .jpeg, properties: [.compressionFactor: quality]) {
          let encoded = "data:image/jpeg;base64," + data.base64EncodedString()
          if encoded.utf8.count < 165000 { return encoded }
        }
      }
    }
    throw Problem("Не удалось уменьшить изображение. Выберите другое фото.")
  }
}

extension Model {
  func editPortrait() {
    let profile = user(me)
    guard
      let existing = profileImage(profile)?.cgImage(forProposedRect: nil, context: nil, hints: nil)
    else {
      hint("Не удалось открыть фото. Выберите другой файл.")
      return
    }
    portraitDraft = PortraitDraft(
      image: existing, original: profile.s("avatarVersion"), existing: true)
    modal = "portrait"
  }
  func pickPortrait() {
    let picker = NSOpenPanel()
    picker.allowedContentTypes = [.image]
    picker.canChooseDirectories = false
    picker.allowsMultipleSelection = false
    guard picker.runModal() == .OK, let url = picker.url else { return }
    let id = UUID()
    let device = state.s("device")
    let profile = me
    portraitRequest = id
    let previous = user(profile).s("avatarVersion")
    Task {
      let source = await Task.detached(priority: .userInitiated) { portraitSource(url) }.value
      guard state.s("device") == device, me == profile, portraitRequest == id, modal.isEmpty,
        tab == 3, panel == "0"
      else { return }
      guard let source else {
        hint("Не удалось открыть фото. Выберите JPEG или PNG.")
        return
      }
      portraitDraft = PortraitDraft(image: source, original: previous)
      modal = "portrait"
    }
  }
}

struct PortraitEditor: View {
  @EnvironmentObject var m: Model
  let draft: PortraitDraft
  @State private var pose: PortraitPose
  init(draft: PortraitDraft) {
    self.draft = draft
    _pose = State(initialValue: draft.initial)
  }
  @State private var start: PortraitPose?
  @State private var initialZoom: CGFloat?
  @State private var warning = ""
  @State private var saving = false
  private var image: CGImage { draft.image }
  private var version: String { m.user(m.me).s("avatarVersion") }
  private var conflict: Bool { version != draft.original }
  private var unchanged: Bool {
    draft.existing && pose.angle == 0 && !pose.fit && pose.zoom == 1
  }
  private var layout: Binding<Bool> {
    Binding(get: { pose.fit }, set: { pose.layout($0) })
  }
  var body: some View {
    VStack(spacing: 9) {
      GeometryReader { geo in
        let side = max(1, min(geo.size.width, geo.size.height))
        stage(side).position(x: geo.size.width / 2, y: geo.size.height / 2)
      }.frame(minHeight: 124, maxHeight: 310)
      controls
      Picker("Кадр", selection: layout) {
        Text("Заполнить").tag(false)
        Text("Целиком").tag(true)
      }.labelsHidden().pickerStyle(.segmented)
      HStack {
        ForEach(photoPalette.indices, id: \.self) { i in
          Button {
            pose.background = i
          } label: {
            Circle().fill(Color(hex: photoPalette[i].code)).frame(width: 28, height: 28).overlay {
              Circle().strokeBorder(Color.divider)
              if i == pose.background {
                Circle().stroke(m.accent, lineWidth: 2).padding(-3)
                Image(systemName: "checkmark").font(.system(size: 12, weight: .bold))
                  .foregroundStyle(i == 0 ? Color.white : Color.black)
              }
            }.frame(maxWidth: .infinity, minHeight: 38).contentShape(Rectangle())
          }.accessibilityLabel(photoPalette[i].name).help(photoPalette[i].name)
            .accessibilityAddTraits(pose.background == i ? .isSelected : [])
        }
      }
      if conflict {
        HStack(spacing: 8) {
          Avatar(uid: m.me, size: 34)
          Text("Фото изменилось на другом устройстве.").foregroundStyle(Color.muted).font(
            .system(size: 13))
        }
      }
      if !warning.isEmpty {
        Text(warning).foregroundStyle(Color.danger).font(.system(size: 13)).lineLimit(2)
      }
      HStack(spacing: 14) {
        Button("Отмена") { m.modal = "" }.foregroundStyle(m.accent).frame(width: 98)
        Big(saving ? "Сохраняем…" : conflict ? "Сохранить мой вариант" : "Сохранить фото") {
          save()
        }.disabled(unchanged)
      }
    }.disabled(saving)
  }
  private var controls: some View {
    HStack(spacing: 10) {
      Icon("minus", "Уменьшить") { pose.scale(pose.zoom - 0.2, image) }.disabled(pose.zoom <= 1)
      Slider(value: Binding(get: { pose.zoom }, set: { pose.scale($0, image) }), in: 1...4)
        .accessibilityLabel("Масштаб")
      Icon("plus", "Увеличить") { pose.scale(pose.zoom + 0.2, image) }.disabled(pose.zoom >= 4)
      Divider().frame(height: 21)
      Icon("rotate.right", "Повернуть вправо") { pose.rotate() }
      Icon("arrow.uturn.backward", "Сбросить") { pose = draft.initial }
    }
  }
  private func stage(_ side: CGFloat) -> some View {
    let size = pose.dimensions(image)
    return ZStack {
      Color(hex: photoPalette[pose.background].code)
      Image(decorative: image, scale: 1).resizable().interpolation(.high)
        .frame(width: size.width * side, height: size.height * side)
        .rotationEffect(.degrees(Double(pose.angle) * 90))
        .offset(x: pose.x * side, y: pose.y * side)
      Path { p in
        let box = CGRect(x: 0, y: 0, width: side, height: side)
        p.addRect(box)
        p.addEllipse(in: box)
      }.fill(.black.opacity(0.62), style: FillStyle(eoFill: true)).frame(width: side, height: side)
      Circle().strokeBorder(.white.opacity(0.8), lineWidth: 1.5)
    }.frame(width: side, height: side).clipShape(RoundedRectangle(cornerRadius: 16)).contentShape(
      Rectangle()
    )
    .gesture(
      DragGesture(minimumDistance: 1).onChanged { value in
        if start == nil { start = pose }
        guard let start else { return }
        pose.x = start.x + value.translation.width / side
        pose.y = start.y + value.translation.height / side
        pose.constrain(image)
      }.onEnded { _ in start = nil }
    )
    .simultaneousGesture(
      MagnificationGesture().onChanged { value in
        if initialZoom == nil { initialZoom = pose.zoom }
        pose.scale((initialZoom ?? 1) * value, image)
      }.onEnded { _ in initialZoom = nil }
    )
    .focusable()
    .onKeyPress(keys: [.leftArrow, .rightArrow, .upArrow, .downArrow]) { press in
      let step: CGFloat = press.modifiers.contains(.shift) ? 0.15 : 0.035
      switch press.key {
      case .leftArrow: pose.x -= step
      case .rightArrow: pose.x += step
      case .upArrow: pose.y -= step
      case .downArrow: pose.y += step
      default: return .ignored
      }
      pose.constrain(image)
      return .handled
    }
    .accessibilityLabel("Область фото. Перемещайте снимок мышью или стрелками")
  }
  private func save() {
    guard !saving, !unchanged else { return }
    let previous = version
    saving = true
    warning = ""
    Task {
      do {
        let jpeg = try pose.jpeg(image)
        try await m.setAvatar(jpeg, previous: previous)
        if m.portraitDraft?.id == draft.id && m.modal == "portrait" { m.modal = "" }
      } catch {
        warning = m.describe(error)
        saving = false
        m.sync()
      }
    }
  }
}
