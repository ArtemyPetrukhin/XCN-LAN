import Foundation

// A single published value keeps the reader, player, chat previews and main
// timeline on the same revision. Messages are immutable dictionary values.
// A local edit or receipt never requires re-sorting all conversations.
struct ChatHistory {
  struct Room {
    let entries: [Obj]
    let main: [Obj]
    let preview: Obj?
    let oldestLoaded: Int?
    let loaded: Int

    init(_ records: [Obj]) {
      entries = records
      main = records.filter { $0.i("thread") == 0 && (!$0.b("deleted") || $0.i("comments") > 0) }
      preview = records.last { !$0.b("deleted") }
      var first: Int?
      var count = 0
      for item in records where !item.b("contextOnly") {
        if first == nil { first = item.seq }
        count += 1
      }
      oldestLoaded = first
      loaded = count
    }
  }

  let generation = UUID()
  private(set) var all = [Obj]()
  private(set) var rooms = [String: Room]()

  func message(_ seq: Int) -> Obj? {
    let offset = Self.lowerBound(all, seq)
    return offset < all.count && all[offset].seq == seq ? all[offset] : nil
  }

  // Preserve edits and tombstones confirmed by sync while an older page
  // was in flight. The page still promotes a parent out of context-only mode.
  func historyRows(_ page: [Obj], room: String, stale: Bool) -> [Obj] {
    page.compactMap { item in
      guard item.s("room") == room else { return nil }
      guard stale, var known = message(item.seq) else { return item }
      if !item.b("contextOnly") { known.removeValue(forKey: "contextOnly") }
      return known
    }
  }

  private static func lowerBound(_ list: [Obj], _ seq: Int) -> Int {
    var low = 0
    var high = list.count
    while low < high {
      let mid = low + (high - low) / 2
      if list[mid].seq < seq { low = mid + 1 } else { high = mid }
    }
    return low
  }

  // Both arguments are ordered, unique by seq. A history page can insert
  // missing records in the middle and include older parents out of band.
  private static func combined(_ previous: [Obj], _ changes: [Obj]) -> [Obj] {
    guard !previous.isEmpty, let start = changes.first else {
      return previous.isEmpty ? changes : previous
    }
    if let last = previous.last, last.seq < start.seq { return previous + changes }
    if changes.count == 1 {
      var result = previous
      let offset = lowerBound(previous, start.seq)
      if previous[offset].seq == start.seq {
        result[offset] = start
      } else {
        result.insert(start, at: offset)
      }
      return result
    }
    var sorted = [Obj]()
    sorted.reserveCapacity(previous.count + changes.count)
    var left = 0
    for item in changes {
      let id = item.seq
      while left < previous.count && previous[left].seq < id {
        sorted.append(previous[left])
        left += 1
      }
      if left < previous.count && previous[left].seq == id { left += 1 }
      sorted.append(item)
    }
    sorted.append(contentsOf: previous[left...])
    return sorted
  }

  mutating func update(_ incoming: [Obj], full: Bool = false, removed: Set<String> = []) {
    if full {
      self = Self()
    } else if !removed.isEmpty {
      for id in removed { rooms.removeValue(forKey: id) }
      all.removeAll { removed.contains($0.s("room")) }
    }
    guard !incoming.isEmpty else { return }
    var changes = [Int: Obj]()
    changes.reserveCapacity(incoming.count)
    for var item in incoming where !removed.contains(item.s("room")) {
      let id = item.seq
      if item.b("contextOnly"), let old = changes[id] ?? message(id), !old.b("contextOnly") {
        item.removeValue(forKey: "contextOnly")
      }
      changes[id] = item
    }
    let delta = changes.values.sorted { $0.seq < $1.seq }
    all = Self.combined(all, delta)
    for (id, edits) in Dictionary(grouping: delta, by: { $0.s("room") }) {
      rooms[id] = Room(Self.combined(rooms[id]?.entries ?? [], edits))
    }
  }
}
