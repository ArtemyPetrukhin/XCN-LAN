import SwiftUI

struct MediaGallery: View {
  @EnvironmentObject var m: Model
  let room: String
  @State private var filter = 0
  @State private var items: [Obj] = []
  @State private var more = false
  @State private var busy = true
  @State private var error = ""
  @State private var cursor = 0
  @State private var retry = 0
  private let keys = ["photo", "video", "audio", "file"]
  var body: some View {
    let deleted = Set(m.entries(room).filter { $0.b("deleted") }.map(\.seq))
    let visible = items.filter { !deleted.contains($0.seq) }
    VStack(spacing: 12) {
      ChoiceStrip(items: ["Фото", "Видео", "Аудио", "Файлы"], selected: filter) { choice in
        guard choice != filter else { return }
        items = []
        more = false
        busy = true
        cursor = 0
        filter = choice
      }
      ScrollView {
        if filter == 0 {
          LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 5), count: 4), spacing: 5) {
            ForEach(visible, id: \.seq) { item in
              MediaThumbnail(item: item).frame(width: 134, height: 134).clipShape(RoundedRectangle(cornerRadius: 9))
            }
          }
        } else {
          LazyVStack(alignment: .leading, spacing: 18) {
            ForEach(visible, id: \.seq) { item in
              VStack(alignment: .leading, spacing: 5) {
                Text(m.user(item.s("uid")).s("name") + " · " + String(item.s("time").prefix(10)))
                  .font(.caption).foregroundStyle(Color.muted)
                FileCard(item: item)
              }
              .frame(maxWidth: .infinity, alignment: .leading)
            }
          }
        }
        if busy { ProgressView().controlSize(.small).padding(24) }
        else if !error.isEmpty {
          Text(error).foregroundStyle(Color.muted).padding()
          Button("Повторить") { retry += 1 }.foregroundStyle(m.accent)
        } else if more {
          Button("Загрузить ещё") { cursor = items.last?.seq ?? 0 }.padding().foregroundStyle(m.accent)
        } else if visible.isEmpty {
          Text("Здесь пока ничего нет").padding(50).foregroundStyle(Color.muted)
        }
      }.frame(maxHeight: 440)
    }.task(id: [filter, cursor, retry]) {
      busy = true
      error = ""
      do {
        let result = try await m.api("media", ["room":room, "filter":keys[filter],"before":cursor])
        guard !Task.isCancelled else {return}
        let page = result.list("messages")
        items.append(contentsOf: page)
        more = page.count == 100
      } catch {
        guard !Task.isCancelled else {return}
        self.error = m.describe(error)
      }
      busy = false
    }
  }
}
