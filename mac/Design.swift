import SwiftUI

func designInk(_ hex: String) -> Color {
  let i = palette.firstIndex(of: hex.lowercased()) ?? 0
  return Color.themed(
    palette[i], ["176D50", "2A706E", "006ABB", "8140BD", "BB3544", "A54905", "B42C76"][i])
}

struct MotionFX: Equatable {
  var kind = "none"
  var speed = 2
  var amount = 6
  var interact = true
  static let kinds = ["none", "fireflies", "aurora", "silk", "dust", "relief", "wind"]
  static let labels = ["Нет", "Светлячки", "Сияние", "Шёлк", "Пыль", "Рельеф", "Ветер"]
  var title: String { Self.labels[Self.kinds.firstIndex(of: kind) ?? 0] }
  var fields: Obj { ["kind": kind, "speed": speed, "amount": amount, "interact": interact] }
}

extension MotionFX {
  init(settings: Obj) {
    self.init()
    guard Self.kinds.contains(settings.s("kind")), settings.s("kind") != "none" else { return }
    kind = settings.s("kind")
    if (1...3).contains(settings.i("speed")) { speed = settings.i("speed") }
    if (1...10).contains(settings.i("amount")) { amount = settings.i("amount") }
    if let enabled = settings["interact"] as? Bool { interact = enabled }
  }
}

// Only portable visual options cross the network. No room IDs or other preferences.
struct ChatDesign: Equatable {
  var background = "default", bubbles = "neutral", density = "normal", corners = 16, time = true
  var pattern = "none", intensity = 9, ink = "", shape = "round", font = "system"
  var motionFX = MotionFX()
  static let patterns = ["none", "dots", "grid", "waves", "orbits"]

  var fields: Obj {
    var result: Obj = [
      "background": background, "bubbles": bubbles, "density": density, "corners": corners,
      "time": time,
      "pattern": pattern, "intensity": intensity, "ink": ink, "shape": shape, "font": font,
    ]
    if motionFX.kind != "none" { result["motionFX"] = motionFX.fields }
    return result
  }
  func resolved(_ accent: String) -> Self {
    guard ink.isEmpty else { return self }
    var copy = self
    copy.ink = palette.contains(accent.lowercased()) ? accent.lowercased() : palette[0]
    return copy
  }

  var color: Color { designInk(ink) }
  var radius: CGFloat { CGFloat(corners) }
  var solid: Bool { bubbles == "solid" }
  var illustrated: Bool { illustrations.contains(background) }
  var readingSurface: Bool { illustrated || motionFX.kind != "none" }
  var showIncoming: Bool {
    background != "default" || pattern != "none" || shape != "round" || motionFX.kind != "none"
  }
  var presetName: String? { Self.presets.first { $0.design == self }?.name }
  func type(_ size: CGFloat) -> Font {
    .system(
      size: size, design: font == "mono" ? .monospaced : font == "round" ? .rounded : .default)
  }
  func gap(_ grouped: Bool) -> CGFloat {
    switch density {
    case "tight": return grouped ? 2 : 8
    case "wide": return grouped ? 8 : 20
    default: return grouped ? 4 : 13
    }
  }

  static let presets: [(name: String, design: ChatDesign)] = [
    (
      "Тушь",
      .init(
        background: "sumi", bubbles: "solid", density: "wide", corners: 18, ink: "#83b9a5",
        font: "round", motionFX: MotionFX(kind: "aurora"))
    ),
    (
      "Ртуть",
      .init(
        background: "chrome", bubbles: "tint", corners: 10, ink: "#b675ff",
        shape: "outline", font: "mono", motionFX: MotionFX(kind: "silk"))
    ),
    (
      "Дюны",
      .init(
        background: "dune", bubbles: "solid", corners: 16, ink: "#ff983c", shape: "tail",
        motionFX: MotionFX(kind: "dust"))
    ),
    (
      "Чаща",
      .init(
        background: "grove", bubbles: "tint", density: "tight", corners: 21, ink: "#1ed760",
        motionFX: MotionFX(kind: "fireflies"))
    ),
    (
      "Атлас",
      .init(
        background: "ocean", bubbles: "tint", corners: 15, ink: "#83b9a5", shape: "outline",
        motionFX: MotionFX(kind: "relief", speed: 1, amount: 7))
    ),
    (
      "Бриз",
      .init(
        background: "graphite", bubbles: "solid", corners: 19, ink: "#51b4ff", font: "round",
        motionFX: MotionFX(kind: "wind", amount: 7))
    ),
    (
      "Мята",
      .init(
        background: "forest", bubbles: "tint", corners: 18, pattern: "dots", intensity: 10,
        ink: "#1ed760", shape: "tail", font: "round")
    ),
    (
      "Лагуна",
      .init(
        background: "ocean", bubbles: "solid", density: "wide", corners: 20, pattern: "waves",
        intensity: 12, ink: "#51b4ff", font: "round")
    ),
    (
      "Черника",
      .init(
        background: "plum", bubbles: "tint", corners: 17, pattern: "orbits", intensity: 13,
        ink: "#b675ff", shape: "tail")
    ),
    (
      "Чертёж",
      .init(
        background: "graphite", bubbles: "tint", density: "tight", corners: 8, pattern: "grid",
        intensity: 11, ink: "#83b9a5", shape: "outline", font: "mono")
    ),
    (
      "Коралл",
      .init(bubbles: "solid", pattern: "dots", intensity: 8, ink: "#ff727c", shape: "tail")
    ),
    (
      "Закат",
      .init(
        background: "plum", bubbles: "solid", corners: 22, time: false, pattern: "waves",
        intensity: 11, ink: "#ff983c", font: "round")
    ),
  ]

  func shuffled() -> Self {
    var next =
      Self.presets.filter { $0.design.background != background }.randomElement()?.design ?? Self()
    let colors: [Int]
    switch next.background {
    case "forest", "grove": colors = [0, 1, 5]
    case "chrome": colors = [2, 3, 6]
    case "dune": colors = [4, 5]
    case "sumi": colors = [0, 1, 2]
    case "ocean": colors = [1, 2, 3]
    case "plum": colors = [3, 4, 5, 6]
    default: colors = Array(palette.indices)
    }
    next.ink = palette[colors.randomElement() ?? 0]
    if !next.illustrated {
      next.pattern = Self.patterns.dropFirst().randomElement() ?? "dots"
      next.intensity = Int.random(in: 6...16)
    }
    next.shape = ["round", "tail", "outline"].randomElement() ?? "round"
    next.corners = next.font == "mono" ? Int.random(in: 7...12) : Int.random(in: 14...22)
    next.time = time
    next.density = density
    return next
  }
}

extension ChatDesign {
  init(settings: Obj) {
    self.init()
    func option(_ key: String, _ values: [String], _ fallback: String) -> String {
      values.contains(settings.s(key)) ? settings.s(key) : fallback
    }
    background = option("background", backgrounds, background)
    bubbles = option("bubbles", ["neutral", "tint", "solid"], bubbles)
    density = option("density", ["normal", "tight", "wide"], density)
    shape = option("shape", ["round", "tail", "outline"], shape)
    pattern = option("pattern", Self.patterns, pattern)
    font = option("font", ["system", "round", "mono"], font)
    ink = option("ink", palette, "")
    motionFX = MotionFX(settings: settings.obj("motionFX"))
    if settings["time"] != nil { time = settings.b("time") }
    if settings["corners"] != nil { corners = min(22, max(6, settings.i("corners"))) }
    if settings["intensity"] != nil { intensity = min(25, max(1, settings.i("intensity"))) }
  }
}

struct ChatBackdrop: View {
  @Environment(\.colorScheme) private var scheme
  let design: ChatDesign
  var scale: CGFloat = 1
  var swatch = false
  var photo: ChatPhoto? = nil

  private var veil: Color {
    if swatch { return .black.opacity(0.06) }
    let dark = scheme == .dark
    let opacity: Double
    switch design.background {
    case "sumi": opacity = dark ? 0.32 : 0.18
    case "chrome": opacity = dark ? 0.26 : 0.28
    case "dune": opacity = 0.24
    default: opacity = dark ? 0.16 : 0.32
    }
    return (dark ? Color.black : .white).opacity(opacity)
  }

  var body: some View {
    backdrop(design.background).overlay {
      if let photo {
        PrivatePhotoLayer(photo: photo)
      } else if design.illustrated, let image = NSImage(named: "wall-\(design.background).jpg") {
        GeometryReader { proxy in
          Image(nsImage: image).resizable().interpolation(.high).scaledToFill()
            .frame(width: proxy.size.width, height: proxy.size.height)
            .clipped().overlay(veil)
        }
      }
    }.overlay {
      if design.pattern != "none" {
        Canvas { context, size in
          var path = Path()
          var dots = Path()
          context.scaleBy(x: scale, y: scale)
          let w = size.width / scale
          let h = size.height / scale
          func dot(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) {
            dots.addEllipse(in: CGRect(x: x - r, y: y - r, width: r * 2, height: r * 2))
          }
          switch design.pattern {
          case "dots":
            for (i, y) in stride(from: CGFloat(9), through: h + 10, by: 17).enumerated() {
              for x in stride(from: CGFloat(5), through: w, by: 22) {
                dot(x + (i.isMultiple(of: 2) ? 11 : 0), y, 1.45)
              }
            }
          case "grid":
            for x in stride(from: CGFloat(8), through: w, by: 32) {
              path.move(to: .init(x: x, y: 0))
              path.addLine(to: .init(x: x, y: h))
            }
            for y in stride(from: CGFloat(8), through: h, by: 32) {
              path.move(to: .init(x: 0, y: y))
              path.addLine(to: .init(x: w, y: y))
              for x in stride(from: CGFloat(8), through: w, by: 64) { dot(x, y, 1.8) }
            }
          case "waves":
            for (i, y) in stride(from: CGFloat(-24), through: h + 36, by: 44).enumerated() {
              let start: CGFloat = i.isMultiple(of: 2) ? -90 : -155
              for offset: CGFloat in [0, 6] {
                path.move(to: .init(x: start, y: y + offset))
                for x in stride(from: start, through: w, by: 156) {
                  path.addCurve(
                    to: .init(x: x + 156, y: y + offset),
                    control1: .init(x: x + 53, y: y - 49 + offset),
                    control2: .init(x: x + 103, y: y + 49 + offset))
                }
              }
            }
          case "orbits":
            for (i, y) in stride(from: CGFloat(8), through: h + 62, by: 94).enumerated() {
              for x in stride(from: CGFloat(-45), through: w + 60, by: 138) {
                let center = x + (i.isMultiple(of: 2) ? 69 : 0)
                let transform = CGAffineTransform(translationX: center, y: y).rotated(by: -0.58)
                for r: CGFloat in [39, 52] {
                  path.addEllipse(
                    in: CGRect(x: -r, y: -r / 2, width: r * 2, height: r), transform: transform)
                }
                let point = CGPoint(x: 39, y: 0).applying(transform)
                dot(point.x, point.y, 3.5)
                dot(center, y, 2)
              }
            }
          default: break
          }
          context.stroke(path, with: .color(.text), lineWidth: 1)
          context.fill(dots, with: .color(.text))
        }.opacity(Double(design.intensity) / 100)
      }
    }.allowsHitTesting(false).accessibilityHidden(true)
  }
}

struct ThemeSwatch: View {
  let design: ChatDesign
  var body: some View {
    ChatBackdrop(design: design, scale: 0.46, swatch: true)
      .frame(height: 65)
      .overlay {
        if design.motionFX.kind == "relief" || design.motionFX.kind == "wind" {
          MotionSample(kind: design.motionFX.kind).clipped()
        }
      }
      .overlay(alignment: design.illustrated ? .bottomTrailing : .center) {
        VStack(spacing: 3) {
          sample(false).frame(maxWidth: .infinity, alignment: .leading)
          sample(true).frame(maxWidth: .infinity, alignment: .trailing)
        }
        .frame(width: design.illustrated ? 44 : 57)
        .shadow(color: .black.opacity(0.2), radius: 2, y: 1)
        .padding(7)
      }
  }

  private func sample(_ mine: Bool) -> some View {
    let fill = mine ? design.color : Color.surface
    let r: CGFloat = design.shape == "tail" ? 1 : 5
    let shape = UnevenRoundedRectangle(
      topLeadingRadius: 5, bottomLeadingRadius: mine ? 5 : r,
      bottomTrailingRadius: mine ? r : 5, topTrailingRadius: 5)
    return shape.fill(mine && design.shape == "outline" ? Color.surface : fill)
      .overlay(
        shape.strokeBorder(mine && design.shape == "outline" ? fill : Color.white.opacity(0.19))
      )
      .frame(
        width: design.illustrated ? (mine ? 31 : 24) : (mine ? 41 : 34),
        height: design.illustrated ? 8 : 11)
  }
}

// Names and times outside message bubbles need a consistent surface over artwork.
struct WallpaperLabel: ViewModifier {
  let enabled: Bool
  func body(content: Content) -> some View {
    content.padding(.horizontal, enabled ? 9 : 0).padding(.vertical, enabled ? 4 : 0)
      .background(enabled ? Color.sidebar.opacity(0.94) : .clear, in: Capsule())
  }
}

struct ChatBubbleSurface: ViewModifier {
  let design: ChatDesign, mine: Bool
  var enabled = true
  func body(content: Content) -> some View {
    let r = design.radius
    let corner = design.shape == "tail" ? 4.0 : r
    let shape = UnevenRoundedRectangle(
      topLeadingRadius: r, bottomLeadingRadius: mine ? r : corner,
      bottomTrailingRadius: mine ? corner : r, topTrailingRadius: r)
    content.background {
      if enabled {
        if mine && design.solid {
          shape.fill(design.color)
        } else {
          shape.fill(mine && design.bubbles == "neutral" ? Color.outgoing : Color.surface)
          if mine && design.bubbles == "tint" { shape.fill(design.color.opacity(0.19)) }
        }
        if design.shape == "outline" {
          let border = mine ? (design.solid ? Color.onAccent : design.color) : Color.muted
          shape.strokeBorder(border.opacity(mine ? 0.62 : 0.38), lineWidth: 1.25)
        }
      }
    }
  }
}

struct DesignPreview: View {
  @State private var expanded = false
  let design: ChatDesign
  var size: CGFloat = 14
  var miniature = false
  var photo: ChatPhoto? = nil
  var body: some View {
    conversation(large: false)
      .overlay(alignment: .topTrailing) {
        Button {
          expanded = true
        } label: {
          Image(systemName: "arrow.up.left.and.arrow.down.right")
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(Color.text)
            .frame(width: 27, height: 27)
            .background(Color.sidebar.opacity(0.86), in: Circle()).contentShape(Circle())
        }.buttonStyle(.plain).padding(8).help("Увеличить предпросмотр")
          .accessibilityLabel("Увеличить предпросмотр")
          .popover(isPresented: $expanded) {
            conversation(large: true)
              .frame(width: 460)
              .overlay(alignment: .topTrailing) {
                Icon("xmark", "Закрыть") { expanded = false }
                  .buttonStyle(.plain).background(Color.sidebar.opacity(0.9), in: Circle()).padding(
                    9)
              }
              .padding(8)
          }
      }
  }
  private func conversation(large: Bool) -> some View {
    VStack(alignment: .leading, spacing: design.gap(false)) {
      if large {
        Text("Сегодня").font(.system(size: 11, weight: .medium)).foregroundStyle(Color.muted)
          .modifier(WallpaperLabel(enabled: true)).frame(maxWidth: .infinity)
      }
      message(false, "Кофе в шесть?", "17:42")
      message(true, "Уже в пути!", "17:44")
      if large {
        message(false, "Встретимся у окна?", "17:45")
        message(true, "Да, до встречи!", "17:46")
      }
    }.frame(minHeight: large ? 308 : miniature ? 88 : max(96, size * 2.6 + 56))
      .padding(large ? 20 : miniature ? 13 : 18)
      .modifier(
        ChatMotion(fx: design.motionFX, enabled: large || (!miniature && !expanded), preview: true)
      )
      .background(ChatBackdrop(design: design, scale: miniature && !large ? 0.7 : 1, photo: photo))
      .clipShape(RoundedRectangle(cornerRadius: 15))
      .overlay(RoundedRectangle(cornerRadius: 15).strokeBorder(Color.divider))
      .accessibilityElement(children: .ignore).accessibilityLabel("Предпросмотр оформления")
  }
  private func message(_ mine: Bool, _ value: String, _ time: String) -> some View {
    let solid = mine && design.solid
    let bubble = mine || design.showIncoming || photo != nil
    return HStack(alignment: .lastTextBaseline, spacing: 7) {
      Text(value).font(design.type(size))
        .foregroundStyle(solid ? Color.onAccent : .text)
      HStack(spacing: 4) {
        if design.time {
          Text(time).foregroundStyle(
            solid ? Color.onAccent.opacity(0.82) : .muted)
        }
        if mine {
          Image(systemName: "checkmark.circle.fill").foregroundStyle(
            solid ? Color.onAccent : design.color)
        }
      }.font(.system(size: 11)).fixedSize()
    }.padding(.horizontal, bubble ? 12 : 0).padding(.vertical, bubble ? 9 : 0)
      .modifier(ChatBubbleSurface(design: design, mine: mine, enabled: bubble))
      .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
  }
}
