import SwiftUI

enum RoomPinAction: String {
  case pin, unpin, first
  var title: String {
    switch self {
    case .pin: return "Закрепить чат"
    case .unpin: return "Открепить чат"
    case .first: return "Поднять на первое место"
    }
  }
  var symbol: String {
    switch self {
    case .pin: return "pin"
    case .unpin: return "pin.slash"
    case .first: return "arrow.up.to.line"
    }
  }
}

extension Model {
  func changeRoomPin(_ id: String, _ action: RoomPinAction) async throws {
    let current = chat(id)
    guard state.i("roomPinAPI") > 0, !current.isEmpty, current.s("kind") != "saved" else {
      throw Problem("Чат недоступен")
    }
    let result = try await api("roomPin", ["room": id, "mode": action.rawValue])
    if action != .unpin && !result.b("same") && search.isEmpty {
      pinScrollRequest += 1
    }
    sync()
  }

  func pinActions(_ room: Obj) -> [RoomPinAction] {
    guard state.i("roomPinAPI") > 0, room.s("kind") != "saved" else { return [] }
    let rank = room.i("pinRank")
    guard rank > 0 else { return [.pin] }
    let showTop = rooms.contains { $0.i("pinRank") > rank && $0.b("archive") == room.b("archive") }
    return showTop ? [.unpin, .first] : [.unpin]
  }
}

struct RoomPinActions: View {
  @EnvironmentObject var m: Model
  let room: Obj
  var compact = false
  var body: some View {
    ForEach(m.pinActions(room), id: \.rawValue) { action in
      if compact {
        Icon(action.symbol, action.title) { apply(action) }
          .foregroundStyle(action == .unpin ? m.accent : Color.muted)
      } else {
        Button {
          apply(action)
        } label: {
          Label(action.title, systemImage: action.symbol)
        }
      }
    }
  }
  private func apply(_ action: RoomPinAction) {
    let id = room.id
    Task {
      do { try await m.changeRoomPin(id, action) } catch { m.hint(m.describe(error)) }
    }
  }
}
