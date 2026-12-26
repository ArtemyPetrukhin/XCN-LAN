import SwiftUI

extension Model {
  func savedCount(_ name: String) -> Int? {
    guard let counts = chat(me)["savedCounts"] as? Obj else { return nil }
    if name.isEmpty { return counts.i("total") }
    return counts.obj("byName").i(name)
  }
}

struct SavedFilters: View {
  @EnvironmentObject var m: Model
  @Binding var filter: Int
  private var pinned: Int { m.current.obj("messagePin").i("count") }

  var body: some View {
    ViewThatFits(in: .horizontal) {
      buttons(padding: 13, count: true)
      buttons(padding: 8, count: true)
      buttons(padding: 6, count: false)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.horizontal, 12).padding(.top, 10)
  }

  private func buttons(padding: CGFloat, count: Bool) -> some View {
    HStack(spacing: 6) {
      if pinned > 0 || filter == 4 {
        Button {
          filter = filter == 4 ? 0 : 4
        } label: {
          HStack(spacing: 4) {
            Image(systemName: "pin.fill").font(.system(size: 12))
            if count && pinned > 0 && m.collection.isEmpty {
              Text(String(pinned)).monospacedDigit()
            }
          }
          .padding(.horizontal, padding).frame(height: 30)
          .background(filter == 4 ? m.accent : Color.surface, in: Capsule())
          .foregroundStyle(filter == 4 ? Color.onAccent : m.accent)
        }
        .accessibilityLabel("Закреплённые записи")
        .accessibilityAddTraits(filter == 4 ? .isSelected : [])
        .help("Закреплённые записи")
      }
      ForEach(0..<4, id: \.self) { i in
        Button {
          filter = i
        } label: {
          Text(["Все", "Медиа", "Файлы", "Ссылки"][i])
            .padding(.horizontal, padding).frame(height: 30)
            .background(filter == i ? m.accent : Color.surface, in: Capsule())
            .foregroundStyle(filter == i ? Color.onAccent : .text)
        }.accessibilityAddTraits(filter == i ? .isSelected : [])
      }
    }.font(.system(size: 13, weight: .medium)).fixedSize()
  }
}

struct SavedEntryHeading: View {
  @EnvironmentObject var m: Model
  let item: Obj
  let author: String

  private var kind: String {
    let source = item.s("source")
    if !source.isEmpty {
      let room = m.chat(source)
      return room.isEmpty ? "Копия" : m.title(room)
    }
    if item["options"] != nil { return "Опрос" }
    if item["tasks"] != nil { return "Список" }
    if item["sticker"] != nil { return "Стикер" }
    if item["design"] != nil { return "Оформление" }
    let type = item.s("mime")
    if type.hasPrefix("image/") { return "Фото" }
    if type.hasPrefix("video/") { return "Видео" }
    if type.hasPrefix("audio/") { return "Аудио" }
    return item.s("file").isEmpty ? "Заметка" : "Файл"
  }

  var body: some View {
    let group = m.collection.isEmpty ? item.s("collection") : ""
    let details = group.isEmpty ? kind : kind == "Заметка" ? group : kind + " · " + group
    let name = author == m.me ? "Вы" : m.user(author).s("name")
    let instant = ChatClock.shared.stamp(item)
    let date =
      instant.day == "Сегодня" || instant.day == "Вчера"
      ? instant.day + ", " + instant.time : instant.compact
    HStack(spacing: 5) {
      Text(name).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.text).help(name)
      Text("· " + details).help(details)
      Spacer(minLength: 0)
      HStack(spacing: 5) {
        if item.b("edited") { Text("изм.") }
        Text(date).monospacedDigit()
        if item.b("pin") {
          Image(systemName: "pin.fill").foregroundStyle(m.accent)
            .rotationEffect(.degrees(23)).accessibilityLabel("Закреплено")
        }
      }.fixedSize().help(instant.full)
    }
    .font(.system(size: 12)).foregroundStyle(Color.muted).lineLimit(1)
  }
}
