import SwiftUI

extension Model {
  func openPlaybackSource(_ item: Obj) {
    let destination = item.s("room")
    guard connected, canJump, !chat(destination).isEmpty else { return }
    if room != destination || searchThread || discussion.seq != item.i("thread") {
      if destination == me { collection = "" }
      openChat(destination)
    }
    openMessage(item.seq, source: .audio)
  }
}

// Only this view observes progress. Updating the playhead must not invalidate
// Workspace and the entire sidebar while the user reads a different room.
struct PlaybackBar: View {
  @EnvironmentObject private var model: Model
  @ObservedObject private var sound = MediaAudio.shared
  @State private var scrub: Double?

  var body: some View {
    if let item = sound.dockItem {
      let destination = item.s("room")
      let author = item.s("uid") == model.me ? "Вы" : model.user(item.s("uid")).s("name")
      let room = destination == model.me ? "Избранное" : model.title(model.chat(destination))
      let title =
        author == room ? room : [author, room].filter { !$0.isEmpty }.joined(separator: " · ")
      let control = sound.loading ? "Отменить загрузку" : sound.playing ? "Пауза" : "Воспроизвести"
      HStack(spacing: 11) {
        Button {
          sound.toggle(item, model: model)
        } label: {
          ZStack {
            Circle().fill(model.accent)
            Image(
              systemName: sound.loading ? "stop.fill" : sound.playing ? "pause.fill" : "play.fill"
            )
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(Color.onAccent)
            .offset(x: sound.loading || sound.playing ? 0 : 1)
          }.frame(width: 32, height: 32)
        }.help(control).accessibilityLabel(control)
        if sound.duration > 10 { skip(-10, item) }
        VStack(spacing: 1) {
          HStack(spacing: 10) {
            Button {
              model.openPlaybackSource(item)
            } label: {
              HStack(spacing: 4) {
                Text(title).font(.system(size: 12, weight: .semibold)).lineLimit(1)
                Image(systemName: "arrow.up.right").font(.system(size: 9, weight: .bold))
              }.contentShape(Rectangle())
            }
            .disabled(!model.canJump || !model.connected)
            .help("К записи").accessibilityLabel("К записи · " + title)
            Spacer(minLength: 5)
            if !sound.problem.isEmpty {
              Text(sound.problem).foregroundStyle(Color.danger).lineLimit(1)
            } else if sound.loading {
              Text("Загрузка…").foregroundStyle(Color.muted)
            } else {
              Text(mediaTime(scrub ?? sound.elapsed) + " / " + mediaTime(sound.duration))
                .monospacedDigit().foregroundStyle(Color.muted)
            }
          }.font(.system(size: 11))
          Slider(
            value: Binding(
              get: { min(scrub ?? sound.elapsed, max(0.01, sound.duration)) },
              set: { scrub = $0 }
            ), in: 0...max(0.01, sound.duration),
            onEditingChanged: { changing in
              if !changing {
                if let destination = scrub, sound.duration > 0 {
                  sound.seek(destination / sound.duration, item: item, model: model)
                }
                scrub = nil
              }
            }
          ).disabled(sound.duration <= 0).controlSize(.small)
            .accessibilityLabel("Перемотка аудио")
        }.frame(maxWidth: 385)
        if sound.duration > 10 { skip(10, item) }
        Button {
          sound.cycleRate()
        } label: {
          Text(sound.rate == 1 ? "1×" : sound.rate == 1.5 ? "1,5×" : "2×")
            .font(.system(size: 12, weight: .semibold)).monospacedDigit().frame(
              width: 42, height: 25
            )
            .foregroundStyle(model.accent).background(model.accent.opacity(0.12), in: Capsule())
        }.accessibilityLabel("Скорость воспроизведения").help("Изменить скорость")
        Button {
          sound.stop()
        } label: {
          Image(systemName: "xmark").font(.system(size: 13, weight: .semibold))
            .foregroundStyle(Color.muted).frame(width: 28, height: 32).contentShape(Rectangle())
        }.help("Остановить аудио").accessibilityLabel("Остановить аудио")
      }
      .frame(maxWidth: .infinity)
      .padding(.horizontal, 16).padding(.vertical, 7)
      .background(Color.sidebar)
      .overlay(alignment: .bottom) { Color.divider.frame(height: 1) }
      .onChange(of: sound.active) { scrub = nil }
      .onDisappear { scrub = nil }
    }
  }
  private func skip(_ seconds: Double, _ item: Obj) -> some View {
    let label = seconds < 0 ? "Назад на 10 секунд" : "Вперёд на 10 секунд"
    return Button {
      sound.skip(seconds, item: item, model: model)
    } label: {
      Image(systemName: seconds < 0 ? "gobackward.10" : "goforward.10").font(
        .system(size: 18, weight: .medium)
      ).frame(width: 30, height: 32).contentShape(Rectangle())
    }.help(label).accessibilityLabel(label)
  }
}
