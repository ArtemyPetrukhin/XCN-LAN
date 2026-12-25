import AppKit

let size = NSSize(width: 660, height: 390)
let image = NSImage(size: size)
image.lockFocus()
NSColor(srgbRed: 0.067, green: 0.075, blue: 0.082, alpha: 1).setFill()
NSBezierPath(rect: NSRect(origin: .zero, size: size)).fill()
let logo = NSImage(contentsOfFile: CommandLine.arguments[1])!
logo.draw(in: NSRect(x: 247, y: 305, width: 166, height: 35))
let arrow = NSBezierPath()
arrow.move(to: NSPoint(x: 297, y: 196))
arrow.line(to: NSPoint(x: 363, y: 196))
arrow.move(to: NSPoint(x: 345, y: 214))
arrow.line(to: NSPoint(x: 363, y: 196))
arrow.line(to: NSPoint(x: 345, y: 178))
arrow.lineWidth = 5
arrow.lineJoinStyle = .round
arrow.lineCapStyle = .round
NSColor(srgbRed: 30 / 255, green: 215 / 255, blue: 96 / 255, alpha: 1).setStroke()
arrow.stroke()
func draw(_ title: String, _ y: CGFloat, _ size: CGFloat, _ color: NSColor) {
  let attributes: [NSAttributedString.Key: Any] = [
    .font: NSFont.systemFont(ofSize: size, weight: .medium), .foregroundColor: color,
  ]
  let line = NSAttributedString(string: title, attributes: attributes)
  line.draw(at: NSPoint(x: 330 - line.size().width / 2, y: y))
}
draw("Перетащите ХСН в «Программы»", 54, 19, .white)
draw(
  "Локальная сеть    ·    Тестовая сборка    ·    macOS 14+", 27, 13,
  NSColor.white.withAlphaComponent(0.67))
image.unlockFocus()
let rep = NSBitmapImageRep(data: image.tiffRepresentation!)!
try rep.representation(using: .png, properties: [:])!.write(
  to: URL(fileURLWithPath: CommandLine.arguments[2]))
