import AppKit

let args = CommandLine.arguments
let ws = NSWorkspace.shared
func write(_ image: NSImage, _ name: String) throws {
  let output = NSImage(size: NSSize(width: 128, height: 128))
  output.lockFocus()
  image.draw(in: NSRect(x: 0, y: 0, width: 128, height: 128))
  output.unlockFocus()
  let bitmap = NSBitmapImageRep(data: output.tiffRepresentation!)!
  let bytes = bitmap.representation(using: .png, properties: [:])!
  try bytes.write(to: URL(fileURLWithPath: args[3]).appendingPathComponent(name + ".png"))
}
try write(ws.icon(forFile: args[1]), "icon-volume")
try write(ws.icon(forFile: args[2]), "icon-app")
let app = Process()
app.executableURL = URL(fileURLWithPath: args[2] + "/Contents/MacOS/XCN")
var environment = ProcessInfo.processInfo.environment
environment["CFFIXED_USER_HOME"] = args[4]
environment["HOME"] = args[4]
app.environment = environment
app.currentDirectoryURL = URL(fileURLWithPath: args[4])
try app.run()
defer {
  app.terminate()
  app.waitUntilExit()
}
Thread.sleep(forTimeInterval: 1.6)
if let running = NSRunningApplication(processIdentifier: app.processIdentifier), let icon = running.icon {
  try write(icon, "icon-running")
  print("PASS NSWorkspace and NSRunningApplication icon lookup")
} else {
  print("Running icon unavailable")
}
