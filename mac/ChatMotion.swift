import SwiftUI

// This class belongs to one view. Cursor events update a target only. A redraw happens
// at the frame rate of the background, independently of the message list.
private final class MotionClock {
  var target: CGPoint?
  private var point: CGPoint?
  private var influence = 0.0
  let time = MotionTime()
  private var phase = 0.0

  func step(_ now: TimeInterval, fx: MotionFX, dark: Bool, paused: Bool) -> MotionFrame {
    let dt = time.step(now, paused: paused)
    phase += dt * (fx.speed == 1 ? 0.56 : fx.speed == 3 ? 1.68 : 1)
    if let target, fx.interact {
      let alpha = 1 - exp(-9 * dt)
      let p = point ?? target
      point = CGPoint(x: p.x + (target.x - p.x) * alpha, y: p.y + (target.y - p.y) * alpha)
      influence += (1 - influence) * alpha
    } else {
      influence *= exp(-4.4 * dt)
      if influence < 0.002 { point = nil }
    }
    return MotionFrame(fx: fx, t: phase, dark: dark, cursor: point, influence: influence)
  }
}

struct ChatMotion: ViewModifier {
  @EnvironmentObject private var m: Model
  @Environment(\.accessibilityReduceMotion) private var reduced
  @State private var clock = MotionClock()
  let fx: MotionFX
  var enabled = true
  var preview = false
  var paused = false
  func body(content: Content) -> some View {
    let active = enabled && fx.kind != "none" && !reduced && m.prefs["motion"] as? Bool != false
    return
      content
      .background {
        if active {
          MotionLayer(fx: fx, clock: clock, preview: preview, paused: paused)
            .allowsHitTesting(false).accessibilityHidden(true).clipped()
        }
      }
      .onContinuousHover { state in
        guard active, !paused, fx.interact else { return }
        switch state {
        case .active(let location): clock.target = location
        case .ended: clock.target = nil
        }
      }
      .onChange(of: active && fx.interact && !paused) { clock.target = nil }
  }
}

private struct MotionLayer: View {
  @Environment(\.colorScheme) private var scheme
  @State private var exposure = MotionWindow()
  #if QA
    @EnvironmentObject private var model: Model
  #endif
  private var renderWindow: MotionWindow {
    #if QA
      // An offscreen AppKit snapshot has no visible key window. Use the
      // existing test focus signal while exercising the real Canvas.
      if let active = model.testWindowActive {
        return MotionWindow(visible: active, focused: active, lowPower: exposure.lowPower)
      }
    #endif
    return exposure
  }
  let fx: MotionFX
  let clock: MotionClock
  let preview: Bool
  let paused: Bool
  var body: some View {
    let fps = exposure.lowPower ? 15.0 : preview ? 20.0 : 24.0
    let freeze = paused || !renderWindow.running
    return ZStack {
      WindowExposure(state: $exposure)
      if renderWindow.visible {
        TimelineView(.animation(minimumInterval: 1 / fps, paused: freeze)) { timeline in
          let frame = clock.step(
            timeline.date.timeIntervalSinceReferenceDate, fx: fx, dark: scheme == .dark, paused: freeze)
          Canvas(rendersAsynchronously: true) { context, size in
            frame.render(context, size)
          }
        }
      }
    }.onChange(of: freeze) { _, stopped in
      if stopped {
        clock.target = nil
        clock.time.pause()
      }
    }.onDisappear {
      clock.target = nil
      clock.time.pause()
    }
  }
}

// Static posters only. The preset grid, compact cards and selectors never start timelines.
struct MotionSample: View {
  let kind: String
  var body: some View {
    LinearGradient(
      colors: kind == "wind" ? [Color(hex: "3D302D"), Color(hex: "1B2940")]
        : [Color(hex: "13292F"), Color(hex: "1E172E")], startPoint: .topLeading,
      endPoint: .bottomTrailing
    )
    .overlay {
      if kind == "none" {
        Image(systemName: "circle.slash").font(.system(size: 17)).foregroundStyle(
          .white.opacity(0.78))
      } else {
        Canvas { context, size in
          let poster = MotionFrame(fx: MotionFX(kind: kind, amount: 9), t: 3.72, dark: true)
          poster.render(context, size)
        }
      }
    }.accessibilityHidden(true)
  }
}

private struct LightSeed {
  let x, y, z, phase, rate: Double
  init(_ n: Int) {
    func unit(_ seed: Int) -> Double {
      let value = sin(Double(seed) * 27.873 + 19.441) * 49823.752
      return value - floor(value)
    }
    let i = n * 5
    x = unit(i)
    y = unit(i + 1)
    z = unit(i + 2)
    phase = unit(i + 3) * .pi * 2
    rate = 0.62 + unit(i + 4) * 0.9
  }
  static let field = (0..<210).map(LightSeed.init)
}

private struct MotionFrame {
  let fx: MotionFX
  let t: Double
  let dark: Bool
  var cursor: CGPoint?
  var influence = 0.0
  private var richness: Double { Double(fx.amount) / 10 }

  func render(_ original: GraphicsContext, _ size: CGSize) {
    guard size.width > 0, size.height > 0 else { return }
    var context = original
    let radius = min(166, max(67, min(size.width, size.height) * 0.31))
    if fx.kind == "relief" || fx.kind == "wind" {
      let field = AmbientField(
        size: size, phase: (t / 32).truncatingRemainder(dividingBy: 1) * 2 * .pi,
        amount: richness, dark: dark, cursor: cursor, power: influence)
      field.draw(fx.kind, &context)
      return
    }
    if dark { context.blendMode = .screen }
    if let cursor {
      let color =
        fx.kind == "silk"
        ? Color(hex: "CEABFF") : fx.kind == "dust" ? Color(hex: "FFB25B") : Color(hex: "77F4D7")
      glow(&context, cursor, radius * 1.2, color, (dark ? 0.22 : 0.27) * influence)
    }
    if fx.kind == "fireflies" || fx.kind == "dust" {
      particles(&context, size, radius, dust: fx.kind == "dust")
    } else if fx.kind == "silk" || fx.kind == "aurora" {
      ribbons(&context, size, radius, silk: fx.kind == "silk")
    }
  }

  private func glow(
    _ context: inout GraphicsContext, _ p: CGPoint, _ r: Double, _ color: Color, _ alpha: Double
  ) {
    let path = Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2))
    let gradient = Gradient(stops: [
      .init(color: color.opacity(alpha), location: 0),
      .init(color: color.opacity(alpha * 0.35), location: 0.42),
      .init(color: color.opacity(0), location: 1),
    ])
    context.fill(path, with: .radialGradient(gradient, center: p, startRadius: 0, endRadius: r))
  }

  private func displace(_ p: CGPoint, _ radius: Double) -> CGPoint {
    guard let cursor else { return p }
    let dx = p.x - cursor.x
    let dy = p.y - cursor.y
    let falloff = max(0, 1 - (dx * dx + dy * dy) / (radius * radius))
    let push = falloff * falloff * influence * 0.78
    return CGPoint(x: p.x + (dx - dy * 0.26) * push, y: p.y + (dy + dx * 0.26) * push)
  }

  private func particles(_ c: inout GraphicsContext, _ s: CGSize, _ radius: Double, dust: Bool) {
    let area = min(1.45, max(0.29, sqrt((s.width * s.height) / 530000)))
    let count = Int((dust ? 36 + 103 * richness : 10 + 38 * richness) * area)
    let scale = min(1.35, max(0.62, area))
    let gold = Color(hex: dark ? "FFD474" : "DF7907")
    let mint = Color(hex: dark ? "95FFD4" : "008967")
    let pale = Color(hex: dark ? "FFF1BF" : "F9BD45")
    for (i, seed) in LightSeed.field.prefix(count).enumerated() {
      let z = 0.35 + seed.z * 0.9
      let u = t * seed.rate
      let a = seed.phase
      let travel = seed.x + u * z * (dust ? 0.046 : 0.008)
      var x = (travel - floor(travel)) * 1.24 - 0.12
      var y = seed.y
      if dust {
        let stream = sin(x * 5.3 - u * 0.55 + a * 0.2)
        x += 0.026 * cos(a + u * 0.67)
        y = 0.42 + 0.13 * stream + (seed.y - 0.38) * 0.93 + 0.045 * sin(u * 1.03 + a)
      } else {
        x += z * (0.041 * sin(u * 0.59 + a) + 0.015 * cos(u * 1.11))
        y += z * (0.091 * cos(u * 0.44 + a) + 0.024 * sin(u * 0.89 + a))
      }
      let pt = displace(CGPoint(x: x * s.width, y: y * s.height), radius)
      let pulse = 0.54 + 0.38 * sin(u * 1.34 + a) + 0.08 * sin(u * 2.41 + a)
      let color = dust ? (i.isMultiple(of: 3) ? pale : gold) : (i.isMultiple(of: 3) ? gold : mint)
      let r = scale * (dust ? 0.48 + 0.8 * z : 0.8 + 1.6 * z)
      if !dust || i.isMultiple(of: 6) {
        glow(&c, pt, r * (dust ? 7 : 9), color, (dust ? 0.22 : 0.37) * pulse)
        glow(&c, pt, r * 3.1, color, (dust ? 0.31 : 0.58) * pulse)
      }
      let dot = Path(ellipseIn: CGRect(x: pt.x - r, y: pt.y - r, width: r * 2, height: r * 2))
      c.fill(dot, with: .color(color.opacity(0.23 + 0.75 * pulse)))
      if !dust {
        c.fill(
          Path(
            ellipseIn: CGRect(
              x: pt.x - r * 0.45, y: pt.y - r * 0.45, width: r * 0.9, height: r * 0.9)),
          with: .color(Color.white.opacity(0.8 * pulse)))
      }
    }
  }

  private func ribbons(_ c: inout GraphicsContext, _ s: CGSize, _ radius: Double, silk: Bool) {
    let w = s.width
    let h = s.height
    let a = Color(hex: silk ? (dark ? "A282FF" : "6A42C0") : (dark ? "33DCB5" : "07827C"))
    let b = Color(hex: silk ? (dark ? "F4BDFD" : "BD4AB2") : (dark ? "88FBCE" : "2F9D98"))
    let d = Color(hex: silk ? (dark ? "85B6FF" : "495DC4") : (dark ? "6A9FDB" : "246E9F"))
    let gain = 0.38 + 0.82 * richness
    let noise = sin(t * 0.19)
    let scale = min(1.3, max(0.5, h / 490))
    let steps = max(28, min(76, Int(w / 14)))
    let count = silk ? 10 + fx.amount * 3 : 3
    for i in 0..<count {
      let f = Double(i) / Double(count - 1)
      let phase = t * 0.26 + f * (silk ? 1.7 : 5.1)
      var path = Path()
      for j in -2...(steps + 2) {
        let x = Double(j) / Double(steps)
        let main = sin(x * 5.1 + phase)
        let ripple = cos(8.8 * x - phase * 0.81 + f * 1.45)
        let y: Double
        if silk {
          let bend = sin(x * 3.4 + noise * 1.9)
          y = 0.49 + 0.22 * main + 0.06 * ripple + (f - 0.5) * (0.18 + 0.28 * bend)
        } else {
          y = 0.28 + 0.4 * f + 0.15 * main + 0.08 * ripple + 0.05 * noise
        }
        let p = displace(CGPoint(x: x * w, y: y * h), radius)
        if j == -2 { path.move(to: p) } else { path.addLine(to: p) }
      }
      let shade = GraphicsContext.Shading.linearGradient(
        Gradient(colors: [a.opacity(0.38), b, d, a.opacity(0.63)]),
        startPoint: CGPoint(x: -w * 0.16 + w * noise * 0.14, y: 0),
        endPoint: CGPoint(x: w * 1.16 + w * noise * 0.14, y: h * 0.48))
      var layer = c
      if silk {
        layer.opacity = gain * (0.24 + 0.095 * cos(f * 16 + phase))
        layer.stroke(path, with: shade, lineWidth: (i.isMultiple(of: 6) ? 1.5 : 0.8) * scale)
      } else {
        // Accumulate only coverage. Repeated low-opacity color gradients
        // visibly quantize the RGB channels on an 8-bit backing surface.
        let drawArea = path.boundingRect.insetBy(dx: -83 * scale, dy: -83 * scale)
        layer.clip(to: Path(drawArea))
        layer.clipToLayer { mask in
          let layers = scale > 1 ? 24 : 14
          for n in 1...layers {
            let distance = Double(n) / Double(layers)
            mask.opacity = (0.16 + 0.59 * (1 - distance)) / Double(layers)
            mask.stroke(path, with: .color(.white),
              lineWidth: (3 + (0.25 * distance + 0.75 * distance * distance) * 158) * scale)
          }
        }
        layer.opacity = min(1, gain * 0.81)
        layer.fill(Path(drawArea), with: shade)
      }
    }
    let center = CGPoint(x: w * (0.5 + 0.26 * sin(t * 0.31)), y: h * (0.43 + 0.19 * cos(t * 0.27)))
    glow(&c, center, min(w, h) * 0.58, b, gain * (silk ? 0.19 : 0.14))
  }
}
