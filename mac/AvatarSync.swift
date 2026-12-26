import AppKit

// The snapshot belongs to one request, so two responses in flight can't
// restore each other's image, even while switching spaces.
struct AvatarSync {
  private var saved = [String: Obj]()
  init(_ users: [Obj]) {
    for user in users {
      if saved.count >= 2000 { break }
      if user.id.utf8.count == 36, !user.s("avatar").isEmpty,
        user.s("avatarVersion").utf8.count == 32
      {
        saved[user.id] = user
      }
    }
  }

  func prepare(_ body: inout Obj) {
    body["avatars"] = 1
    body["knownAvatars"] = saved.mapValues { $0.s("avatarVersion") }
  }

  func restore(_ data: inout Obj) {
    guard data.i("avatarAPI") > 0 else { return }
    data["users"] = data.list("users").map { user -> Obj in
      guard user["avatar"] == nil, let previous = saved[user.id],
        previous.s("avatarVersion") == user.s("avatarVersion")
      else { return user }
      var restored = user
      restored["avatar"] = previous["avatar"]
      return restored
    }
  }
}

func withAvatar(_ user: Obj, value: String, version: String) -> Obj {
  var revised = user
  revised["avatar"] = value.isEmpty ? nil : value
  revised["avatarVersion"] = version.isEmpty ? nil : version
  return revised
}

@MainActor final class AvatarImages {
  private struct Entry {
    let image: NSImage
    let cost: Int
    var accessed: Int
  }
  private var decoded = [String: Entry]()
  private var tick = 0
  private var cost = 0
  private let limit = 16 * 1024 * 1024
  func clear() {
    decoded.removeAll()
    tick = 0
    cost = 0
  }

  private func cache(_ image: NSImage, key: String, bytes: Int) {
    let rep = image.representations.first
    let w = rep?.pixelsWide ?? 512
    let h = rep?.pixelsHigh ?? 512
    guard w > 0, h > 0, w <= 512, h <= 512 else { return }
    let size = w * h * 4 + bytes
    guard size <= limit else { return }
    while cost + size > limit || decoded.count >= 80 {
      guard let oldest = decoded.min(by: { $0.value.accessed < $1.value.accessed }) else { break }
      decoded.removeValue(forKey: oldest.key)
      cost -= oldest.value.cost
    }
    decoded[key] = Entry(image: image, cost: size, accessed: tick)
    cost += size
  }

  func image(_ user: Obj) -> NSImage? {
    let photo = user.s("avatar")
    guard !photo.isEmpty else { return nil }
    let version = user.s("avatarVersion")
    tick += 1
    let key = user.id + "/" + version
    if !version.isEmpty, let existing = decoded[key] {
      decoded[key]?.accessed = tick
      return existing.image
    }
    guard photo.hasPrefix("data:image/jpeg;base64,"),
      let data = Data(base64Encoded: String(photo.dropFirst("data:image/jpeg;base64,".count))),
      let image = NSImage(data: data)
    else { return nil }
    if !version.isEmpty {
      cache(image, key: key, bytes: data.count)
    }
    return image
  }
}

extension Model {
  func profileImage(_ user: Obj) -> NSImage? { profileImages.image(user) }
}
