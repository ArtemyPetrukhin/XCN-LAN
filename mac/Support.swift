import AppKit
import CoreImage.CIFilterBuiltins
import Security
import SwiftUI
import SystemConfiguration
import UserNotifications

typealias Obj = [String: Any]
extension Dictionary where Key == String, Value == Any {
  func s(_ k: String) -> String { self[k] as? String ?? "" }
  func i(_ k: String) -> Int { self[k] as? Int ?? 0 }
  func b(_ k: String) -> Bool { self[k] as? Bool ?? (i(k) != 0) }
  func list(_ k: String) -> [Obj] { self[k] as? [Obj] ?? [] }
  func obj(_ k: String) -> Obj { self[k] as? Obj ?? [:] }
  var id: String { s("id") }
  var seq: Int { i("seq") }
  var encoded: Data { (try? JSONSerialization.data(withJSONObject: self)) ?? Data() }
  var preview: String { s("text").isEmpty ? s("filename") : s("text") }
}
extension Data {
  var json: Obj { (try? JSONSerialization.jsonObject(with: self)) as? Obj ?? [:] }
}
struct Problem: LocalizedError {
  var message: String
  var errorDescription: String? { message }
  init(_ message: String) { self.message = message }
}
struct Adapter: Identifiable {
  let id: String, ip: String, mask: String, title: String
  var label: String { "\(title) · \(id)   \(ip)/\(mask)" }
  static var all: [Self] {
    var raw: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&raw) == 0, let first = raw else { return [] }
    defer { freeifaddrs(first) }
    var result: [Self] = []
    let hardware = SCNetworkInterfaceCopyAll() as? [SCNetworkInterface] ?? []
    for ptr in sequence(first: first, next: { $0.pointee.ifa_next }) {
      let a = ptr.pointee
      let n = String(cString: a.ifa_name)
      guard n.hasPrefix("en"), let addr = a.ifa_addr, addr.pointee.sa_family == AF_INET,
        let net = a.ifa_netmask,
        let dev = hardware.first(where: { (SCNetworkInterfaceGetBSDName($0) as String?) == n }),
        let type = SCNetworkInterfaceGetInterfaceType(dev) as String?,
        ["IEEE80211", "Ethernet"].contains(type)
      else { continue }
      var buf = [CChar](repeating: 0, count: 64)
      getnameinfo(
        addr, socklen_t(addr.pointee.sa_len), &buf, socklen_t(buf.count), nil, 0, NI_NUMERICHOST)
      let ip = String(cString: buf)
      let parts = ip.split(separator: ".").compactMap { Int($0) }
      guard parts.count == 4,
        parts[0] == 10 || (parts[0] == 192 && parts[1] == 168)
          || (parts[0] == 172 && (16...31).contains(parts[1]))
      else { continue }
      let mask = net.withMemoryRebound(to: sockaddr_in.self, capacity: 1) {
        $0.pointee.sin_addr.s_addr.nonzeroBitCount
      }
      result.append(
        Self(
          id: n, ip: ip, mask: String(mask),
          title: SCNetworkInterfaceGetLocalizedDisplayName(dev) as String? ?? n))
    }
    return result
  }
}
final class Bonjour: NSObject, NetServiceBrowserDelegate, NetServiceDelegate {
  private var browser: NetServiceBrowser?
  private var list: [NetService] = []
  private(set) var entries: [String: String] = [:]
  private(set) var nodes: [String: String] = [:]
  private(set) var unavailable = false
  var changed: (() -> Void)?
  var published: NetService?
  func browse() {
    stopBrowsing()
    let search = NetServiceBrowser()
    browser = search
    unavailable = false
    search.delegate = self
    search.searchForServices(ofType: "_xcnchat._tcp.", inDomain: "local.")
    changed?()
  }
  func stopBrowsing() {
    browser?.delegate = nil
    browser?.stop()
    browser = nil
    list.forEach { $0.delegate = nil; $0.stop() }
    list.removeAll()
    entries.removeAll()
    nodes.removeAll()
    unavailable = false
  }
  func netServiceBrowser(_ b: NetServiceBrowser, didNotSearch errorDict: [String: NSNumber]) {
    guard b === browser else { return }
    stopBrowsing()
    unavailable = true
    changed?()
  }
  func publish(_ name: String, _ port: Int, _ node: String, _ url: String) {
    published?.stop()
    let service = NetService(
      domain: "local.", type: "_xcnchat._tcp.", name: String(name.prefix(18)), port: Int32(port))
    service.setTXTRecord(
      NetService.data(fromTXTRecord: [
        "node": Data(node.utf8), "v": Data("1".utf8), "url": Data(url.utf8),
      ]))
    service.publish()
    published = service
  }
  func netServiceBrowser(_ b: NetServiceBrowser, didFind s: NetService, moreComing: Bool) {
    guard b === browser else { return }
    list.append(s)
    s.delegate = self
    s.resolve(withTimeout: 6)
  }
  func netServiceBrowser(_ b: NetServiceBrowser, didRemove s: NetService, moreComing: Bool) {
    guard b === browser else { return }
    list.removeAll { service in
      guard service.name == s.name else { return false }
      service.delegate = nil
      service.stop()
      return true
    }
    nodes.removeValue(forKey: s.name)
    entries.removeValue(forKey: s.name)
    changed?()
  }
  func netServiceDidResolveAddress(_ s: NetService) {
    guard list.contains(where: { $0 === s }), let data = s.txtRecordData() else { return }
    let record = NetService.dictionary(fromTXTRecord: data)
    guard let value = record["url"], let str = String(data: value, encoding: .utf8),
      let target = JoinAddress(str, fromCode: true), !target.existing else { return }
    if let raw = record["node"], let id = String(data: raw, encoding: .utf8),
      UUID(uuidString: id) != nil {
      nodes[s.name] = id
    } else {
      nodes.removeValue(forKey: s.name)
    }
    entries[s.name] = str
    changed?()
  }
}
enum Vault {
  static func query(_ account: String) -> Obj {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "local.xcn.chat.lan", kSecAttrAccount as String: account,
    ]
  }
  static func read(_ account: String) -> String {
    var q = query(account)
    q[kSecReturnData as String] = true
    var value: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &value) == errSecSuccess, let data = value as? Data
    else { return "" }
    return String(decoding: data, as: UTF8.self)
  }
  static func save(_ token: String, _ account: String) throws {
    var q = query(account)
    SecItemDelete(q as CFDictionary)
    if !token.isEmpty {
      q[kSecValueData as String] = Data(token.utf8)
      guard SecItemAdd(q as CFDictionary, nil) == errSecSuccess else {
        throw Problem("Не удалось сохранить сеанс в Связке ключей")
      }
    }
  }
}
func copyText(_ text: String) {
  NSPasteboard.general.clearContents()
  NSPasteboard.general.setString(text, forType: .string)
}
func confirm(_ title: String, _ info: String) -> Bool {
  let a = NSAlert()
  a.messageText = title
  a.informativeText = info
  a.addButton(withTitle: "Продолжить")
  a.addButton(withTitle: "Отмена")
  return a.runModal() == .alertFirstButtonReturn
}
func pick(_ folder: Bool = false) -> URL? {
  let panel = NSOpenPanel()
  panel.canChooseDirectories = folder
  panel.canChooseFiles = !folder
  panel.canCreateDirectories = folder
  return panel.runModal() == .OK ? panel.url : nil
}
func qr(_ link: String) -> NSImage {
  let q = CIFilter.qrCodeGenerator()
  q.message = Data(link.utf8)
  q.correctionLevel = "M"
  guard let i = q.outputImage?.transformed(by: CGAffineTransform(scaleX: 10, y: 10)),
    let cg = CIContext().createCGImage(i, from: i.extent)
  else { return NSImage() }
  return NSImage(cgImage: cg, size: NSSize(width: 220, height: 220))
}
final class NoRedirect: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) { completionHandler(nil) }
}
final class Helper {
  let process = Process(), stdin = Pipe(), stdout = Pipe()
  init(_ config: Obj) throws {
    process.executableURL = Bundle.main.bundleURL.appendingPathComponent(
      "Contents/Helpers/xcn-server")
    process.standardInput = stdin
    process.standardOutput = stdout
    try process.run()
    try stdin.fileHandleForWriting.write(contentsOf: config.encoded + Data([10]))
  }
  func output() async throws -> Obj {
    let file = stdout.fileHandleForReading
    let answer = await Task.detached { file.availableData.json }.value
    if answer.isEmpty { throw Problem("Сервер завершился без ответа") }
    return answer
  }
  func stop() { try? stdin.fileHandleForWriting.close() }
  deinit { stop() }
}
