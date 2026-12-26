import SwiftUI

struct StickerPack: Decodable, Identifiable {
  let id: String
  let title: String
  let labels: [String]
  var ids: [String] { labels.indices.map { id + "-" + String($0 + 1) } }
}
enum Stickers {
  static let packs: [StickerPack] = {
    guard let url = Bundle.main.url(forResource: "sticker-packs", withExtension: "json"),
      let data = try? Data(contentsOf: url),
      let list = try? JSONDecoder().decode([StickerPack].self, from: data)
    else { return [] }
    return list
  }()
  static let ids = packs.flatMap(\.ids)
  static func pack(_ id: String) -> StickerPack? { packs.first { $0.ids.contains(id) } }
  static func title(_ id: String) -> String {
    guard let p = pack(id), let index = p.ids.firstIndex(of: id) else { return "Стикер" }
    return p.labels[index]
  }
  static func side(_ id: String) -> CGFloat { id.hasPrefix("law-") ? 188 : 160 }
}
extension Model {
  var currentPack: StickerPack? {
    Stickers.packs.first { $0.id == selectedPack } ?? Stickers.packs.first
  }
  func openPack(for id: String) {
    guard let pack = Stickers.pack(id) else { return }
    selectedPack = pack.id
    modal = "stickers"
  }
  func sendSticker(_ id: String) {
    guard !room.isEmpty, Stickers.ids.contains(id) else { return }
    if edit.seq != 0 {
      hint("Сначала завершите редактирование")
      return
    }
    if modal == "stickers" { modal = "" }
    send(["sticker": id, "text": "Стикер · " + Stickers.title(id)])
  }
}
struct PackTile: View {
  let id: String
  let side: CGFloat
  let action: () -> Void
  @State var hot = false
  var body: some View {
    Button(action: action) {
      Image(nsImage: NSImage(named: id) ?? NSImage()).resizable().interpolation(.high)
        .scaledToFit().padding(5).frame(width: side, height: side)
        .scaleEffect(hot ? 1.075 : 1)
        .background(
          hot ? Color.text.opacity(0.07) : Color.clear, in: RoundedRectangle(cornerRadius: 14)
        )
        .contentShape(Rectangle())
    }.onHover { hot = $0 }.animation(.easeOut(duration: 0.14), value: hot)
      .help(Stickers.title(id)).accessibilityLabel(Stickers.title(id))
  }
}
struct PackSelector: View {
  @EnvironmentObject var m: Model
  var body: some View {
    HStack(spacing: 5) {
      ForEach(Stickers.packs) { pack in
        let selected = pack.id == m.currentPack?.id
        Button {
          m.selectedPack = pack.id
        } label: {
          HStack(spacing: 6) {
            if let sample = pack.ids.first {
              Image(nsImage: NSImage(named: sample) ?? NSImage()).resizable().interpolation(.high)
                .scaledToFit().frame(width: 30, height: 30).accessibilityHidden(true)
            }
            Text(pack.title).font(.system(size: 13, weight: .semibold)).lineLimit(1)
              .minimumScaleFactor(0.86)
          }.frame(maxWidth: .infinity, minHeight: 40).contentShape(Rectangle())
            .background(
              selected ? m.accent.opacity(0.13) : Color.surface,
              in: RoundedRectangle(cornerRadius: 12)
            )
            .overlay {
              RoundedRectangle(cornerRadius: 12).strokeBorder(
                selected ? m.accent.opacity(0.6) : .clear)
            }
        }.accessibilityLabel(pack.title).accessibilityAddTraits(selected ? .isSelected : [])
      }
    }
  }
}
struct StickerGrid: View {
  @EnvironmentObject var m: Model
  var side: CGFloat = 96
  var close: () -> Void = {}
  var body: some View {
    LazyVGrid(columns: Array(repeating: GridItem(.fixed(side), spacing: 5), count: 3), spacing: 4) {
      ForEach(m.currentPack?.ids ?? [], id: \.self) { id in
        PackTile(id: id, side: side) {
          close()
          m.sendSticker(id)
        }
      }
    }.frame(width: side * 3 + 10)
  }
}
struct ChatSymbols: View {
  @EnvironmentObject var m: Model
  @Binding var text: String
  @Binding var shown: Bool
  @Binding var selected: Int
  var body: some View {
    VStack(spacing: 12) {
      ChoiceStrip(items: ["Эмодзи", "Стикеры"], selected: selected) { selected = $0 }
      if selected == 1 {
        PackSelector()
        StickerGrid { shown = false }
      } else {
        LazyVGrid(columns: Array(repeating: GridItem(.fixed(38), spacing: 6), count: 6), spacing: 5)
        {
          ForEach(quickEmoji, id: \.self) { v in
            EmojiChoice(symbol: v) {
              text += v
              shown = false
              m.composerFocus += 1
            }
          }
        }
      }
    }.frame(width: selected == 1 ? 298 : 274).padding(13).buttonStyle(.plain).foregroundStyle(
      Color.text)
  }
}
struct RainView: View {
  @EnvironmentObject var m: Model
  @Environment(\.accessibilityReduceMotion) var reduce
  @State private var exposure = MotionWindow()
  @State private var clock = MotionTime()
  var value: String
  var body: some View {
    let paused = reduce || !exposure.running || m.prefs["motion"] as? Bool == false
    return TimelineView(
      .animation(minimumInterval: exposure.lowPower ? 1 / 15 : 1 / 24, paused: paused)
    ) { context in
      let _ = clock.step(context.date.timeIntervalSinceReferenceDate, paused: paused)
      let phase = clock.elapsed
      Canvas { c, size in
        guard size.width > 0 else { return }
        for i in 0..<98 {
          let z = Double(i % 7) / 6
          let h = size.height + 40
          let x = (Double(i) * 19.241).truncatingRemainder(dividingBy: size.width)
          let y =
            (phase * (36 + 100 * z) + Double(i) * 91.2)
            .truncatingRemainder(dividingBy: h) - 25
          var drop = Path()
          drop.move(to: CGPoint(x: x, y: y))
          drop.addLine(to: CGPoint(x: x - 1 - z, y: y + 7 + 16 * z))
          c.stroke(drop, with: .color(.white.opacity(0.09 + 0.2 * z)), lineWidth: 0.6 + z)
        }
      }
    }.frame(height: 216).background(
      LinearGradient(
        colors: [Color(hex: "345580"), Color(hex: "0E1A2C")], startPoint: .topLeading,
        endPoint: .bottomTrailing)
    )
    .overlay {
      ScrollView {
        Text(value).font(.system(size: 19, weight: .semibold)).foregroundStyle(.white)
          .multilineTextAlignment(.center).textSelection(.enabled).padding(20).frame(
            maxWidth: .infinity, minHeight: 216)
      }
    }
    .clipShape(RoundedRectangle(cornerRadius: 16))
    .background { WindowExposure(state: $exposure).allowsHitTesting(false) }
    .onChange(of: paused) { _, stopped in if stopped { clock.pause() } }
    .onDisappear { clock.pause() }
  }
}
