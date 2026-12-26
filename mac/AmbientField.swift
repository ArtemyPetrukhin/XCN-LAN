import SwiftUI

// Match the 32-second loop used by the web player. The same geometry is
// drawn once for a thumbnail, with fewer contour samples at small sizes.
struct AmbientField {
  let size: CGSize
  let phase, amount: Double
  let dark: Bool
  let cursor: CGPoint?
  let power: Double
  private var unit: Double { min(size.width, size.height) }
  private var small: Bool { unit < 120 }
  private var scale: Double { small ? 0.65 : max(0.62, min(1.6, unit / 550)) }
  private var opacity: Double { small ? 1.15 : 0.34 + 0.66 * amount }
  private let turn = Double.pi * 2
  func draw(_ kind: String, _ c: inout GraphicsContext) {
    guard unit >= 1 else { return }
    if kind == "relief" {
      for i in 0..<2 { coast(i, &c) }
    } else {
      wind(&c)
    }
    if power > 0.01, let point = cursor {
      wash(&c, point, unit * 0.28, Color(hex: dark ? "A5EDF5" : "4F8EB4"), opacity * power * 0.23)
    }
  }
  private func wash(
    _ c: inout GraphicsContext, _ p: CGPoint, _ r: CGFloat, _ color: Color, _ alpha: Double
  ) {
    let rect = CGRect(x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r)
    c.fill(
      Path(ellipseIn: rect),
      with: .radialGradient(
        Gradient(colors: [color.opacity(alpha), color.opacity(0)]), center: p, startRadius: 0,
        endRadius: r))
  }
  private func coast(_ i: Int, _ c: inout GraphicsContext) {
    let layers = small ? 9 : Int((9 + 18 * amount).rounded())
    let samples = small ? 56 : 104
    let t = phase + Double(i) * 2.35
    let cx = (i == 0 ? 0.15 : 0.88) * size.width + unit * 0.056 * sin(t)
    let cy = (i == 0 ? 0.26 : 0.79) * size.height + unit * 0.06 * cos(t)
    let tilt = (i == 0 ? -0.54 : -0.85) + 0.14 * sin(t)
    let ct = cos(tilt)
    let st = sin(tilt)
    let color = Color(hex: i == 0 ? (dark ? "6BDFD1" : "136E7B") : (dark ? "8BB5FF" : "415695"))
    wash(&c, CGPoint(x: cx, y: cy), unit * 0.65, color, 0.165 * opacity)
    for layer in 0..<layers {
      let k = Double(layer) / Double(layers - 1)
      let radius = unit * (0.052 + 0.55 * k)
      let alpha = (0.72 + 0.28 * cos(t + 4 * k)) * (1 - k * k * k) * opacity
      func vertex(_ theta: Double) -> CGPoint {
        let q =
          radius
          * (1 + 0.137 * sin(3 * theta + t + 0.8 * k) + 0.07 * cos(5 * theta - 2 * t + k) + 0.028
            * sin(8 * theta + t))
        let u = q * cos(theta) * 1.29
        let v = q * sin(theta) * 0.78
        var point = CGPoint(x: cx + ct * u - st * v, y: cy + st * u + ct * v)
        if let p = cursor {
          let dx = point.x - p.x
          let dy = point.y - p.y
          let shift = power * 0.38 * exp(-16 * (dx * dx + dy * dy) / (unit * unit))
          point.x += dx * shift
          point.y += dy * shift
        }
        return point
      }
      var path = Path()
      path.move(to: vertex(0))
      for n in 1..<samples { path.addLine(to: vertex(turn * Double(n) / Double(samples))) }
      path.closeSubpath()
      let major = layer % 5 == 2
      let width = scale * (major ? 1.55 : 1)
      c.stroke(
        path, with: .color(color.opacity(alpha * (major ? 0.67 : 0.38))),
        style: .init(lineWidth: width, lineJoin: .round))
      if major && k < 0.82 {
        let dot = vertex(t + 1.7 * Double(layer))
        wash(&c, dot, scale * 11, color, alpha * 0.43)
        let r = 2 * scale
        let bounds = CGRect(x: dot.x - r, y: dot.y - r, width: 2 * r, height: 2 * r)
        c.fill(Path(ellipseIn: bounds), with: .color(color.opacity(min(1, alpha + 0.22))))
      }
    }
  }
  private func wind(_ c: inout GraphicsContext) {
    let w = size.width
    let h = size.height
    let t = phase
    let warm = Color(hex: dark ? "F3C08A" : "894D2E")
    let cold = Color(hex: dark ? "9EBBF0" : "415388")
    let step = max(small ? 7 : 18, sqrt(w * h / (small ? 108 : 290 + 620 * amount)))
    let columns = Int(ceil(w / step))
    let rows = Int(ceil(h / step))
    // Batch the drawing into a fixed number of strokes, even on a large display.
    var paths = Array(repeating: Path(), count: 16)
    wash(
      &c, CGPoint(x: w * 0.19, y: h * (0.65 + 0.13 * sin(t))), unit * 0.58, warm, 0.125 * opacity)
    wash(
      &c, CGPoint(x: w * 0.83, y: h * (0.26 + 0.13 * cos(t))), unit * 0.68, cold, 0.118 * opacity)
    for row in 0..<rows {
      for col in 0..<columns {
        let u = (Double(col) + 0.5) / Double(columns)
        let v = (Double(row) + 0.5) / Double(rows)
        let x = w * u
        let y = h * v
        let wave = sin(5 * u + 2.7 * v + t) + 0.56 * cos(8 * v - 2 * t + 3 * u)
        let spin = 0.47 * wave + 0.4 * cos(6 * u - 2 * v - t) - 0.48
        var influence = 0.0
        if let p = cursor {
          let dx = (x - p.x) / unit
          let dy = (y - p.y) / unit
          influence = power * exp(-12 * (dx * dx + dy * dy))
        }
        let angle = spin + influence * 2.1
        let crest = 0.5 + 0.5 * cos(8 * v - 4 * u + wave - 2 * t)
        let length = step * (0.074 + 0.233 * crest + 0.07 * influence)
        let vx = length * cos(angle)
        let vy = length * sin(angle)
        let idx = min(15, Int(2 + 11.2 * crest + 5.2 * influence))
        paths[idx].move(to: CGPoint(x: x - vx, y: y - vy))
        paths[idx].addLine(to: CGPoint(x: x + vx, y: y + vy))
      }
    }
    let drift = 0.14 * w * sin(t)
    let ink = GraphicsContext.Shading.linearGradient(
      Gradient(colors: [warm, cold]),
      startPoint: CGPoint(x: drift + 0.2 * w, y: h * 0.78),
      endPoint: CGPoint(x: drift + 0.8 * w, y: h * 0.22))
    var brush = c
    for (i, path) in paths.enumerated() {
      brush.opacity = opacity * (0.13 + Double(i) * 0.0385)
      let width = scale * (1.2 + Double(i) * 0.0585)
      brush.stroke(path, with: ink, style: .init(lineWidth: width, lineCap: .round))
    }
  }
}
