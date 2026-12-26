import Foundation

// Acknowledging received bytes never marks a message as read. Process one
// bounded request at a time, even if a fresh snapshot supersedes it in flight.
@MainActor final class DeliveryReceipts {
  private var queued = [String: Int]()
  private var submitted = [String: Int]()
  private var task: Task<Void, Never>?
  private var batched = false
  private var generation = 0
  func stop() {
    generation += 1
    task?.cancel()
    task = nil
    queued.removeAll()
    submitted.removeAll()
  }
  func update(_ model: Model) {
    batched = model.state.i("deliveryAPI") >= 1
    queued = [:]
    var confirmed = [String: Int]()
    for room in model.rooms {
      let id = room.id
      let got = room.i("got")
      guard let last = model.book.rooms[id]?.entries.last?.seq, last > got else { continue }
      if let committed = submitted[id], committed >= last {
        confirmed[id] = committed
      } else {
        queued[id] = last
      }
    }
    submitted = confirmed
    guard task == nil, !queued.isEmpty else { return }
    let g = generation
    task = Task { [weak model] in
      defer { if g == generation { task = nil } }
      var attempt = 0
      while let m = model, g == generation, !queued.isEmpty, !Task.isCancelled {
        let chunk = Dictionary(
          uniqueKeysWithValues: queued.prefix(batched ? 128 : 1).map { ($0.key, $0.value) })
        guard let (room, seq) = chunk.first else { break }
        var success = false
        do {
          if batched {
            _ = try await m.api("delivered", ["items": chunk])
          } else {
            _ = try await m.api("ack", ["room": room, "seq": seq])
          }
          success = true
        } catch is CancellationError { return } catch {
          guard g == generation, !Task.isCancelled else { return }
          if attempt < 3 && (batched || error is URLError) {
            let delay = 250 << attempt
            attempt += 1
            try? await Task.sleep(for: .milliseconds(delay))
            continue
          }
        }
        guard g == generation, !Task.isCancelled else { return }
        attempt = 0
        for (id, seq) in chunk where queued[id] == seq {
          queued.removeValue(forKey: id)
          if success { submitted[id] = seq }
        }
      }
    }
  }
}
