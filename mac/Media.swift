import AVFoundation
import Combine
import SwiftUI

// Photos belong to the current room. The playback bar stays available
// across rooms, but neither viewer survives deletion or lost membership.
extension Model {
  func watchMedia(_ item: Obj, acrossRooms: Bool = false, close: @escaping () -> Void) -> AnyCancellable {
    let seq = item.seq
    let left = $room.removeDuplicates().dropFirst().map { _ in () }
    let removed = $book.filter { $0.message(seq)?.b("deleted") == true }.map { _ in () }
    let access = $state.filter { state in
      !state.list("rooms").contains { $0.id == item.s("room") }
    }.map { _ in () }
    if acrossRooms { return removed.merge(with: access).first().sink { _ in close() } }
    return left.merge(with: removed, access).first().sink { _ in close() }
  }
}

private func mediaBytes(_ item: Obj) -> String {
  ByteCountFormatter.string(fromByteCount: Int64(item.i("size")), countStyle: .file)
}

func mediaTime(_ seconds: Double) -> String {
  let value = max(0, Int(seconds))
  if value >= 3600 {
    return String(format: "%d:%02d:%02d", value / 3600, value / 60 % 60, value % 60)
  }
  return String(format: "%d:%02d", value / 60, value % 60)
}

// Decode only short samples of the actual sound. Unsupported formats still have
// a normal seek bar. Analysis never holds up playback or keeps an audio file.
private func readPeaks(_ data: Data, suffix: String) -> [CGFloat] {
  let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  do {
    try FileManager.default.createDirectory(
      at: folder, withIntermediateDirectories: false,
      attributes: [.posixPermissions: 0o700])
    defer { try? FileManager.default.removeItem(at: folder) }
    let path = folder.appendingPathComponent("wave").appendingPathExtension(suffix)
    try data.write(to: path)
    let file = try AVAudioFile(forReading: path)
    let count = 76
    guard file.length >= count,
      let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 4096)
    else { return [] }
    let block = AVAudioFrameCount(min(4096, file.length / Int64(count)))
    var values = [CGFloat]()
    for i in 0..<count {
      try Task.checkCancellation()
      file.framePosition = file.length * Int64(i) / Int64(count)
      try file.read(into: buffer, frameCount: block)
      guard let channel = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return [] }
      var peak: Float = 0
      for j in 0..<Int(buffer.frameLength) { peak = max(peak, abs(channel[j])) }
      values.append(CGFloat(peak))
    }
    let maximum = max(values.max() ?? 0, 0.001)
    return values.map { sqrt($0 / maximum) }
  } catch {
    return []
  }
}

@MainActor final class MediaAudio: ObservableObject {
  static let shared = MediaAudio()
  @Published private(set) var active = ""
  @Published private(set) var loading = false
  @Published private(set) var playing = false
  @Published private(set) var problem = ""
  @Published private(set) var rate: Float = 1
  @Published private(set) var peaks = [CGFloat]()
  private var player: AVAudioPlayer?
  private var watch: AnyCancellable?
  private var loadTask: Task<Void, Never>?
  private var progressTask: Task<Void, Never>?
  private var analysisTask: Task<[CGFloat], Never>?
  private var pending: Double = 0
  private var ended = false
  private var source: Obj?
  var dockItem: Obj? { ended ? nil : source }

  var duration: Double { player?.duration ?? 0 }
  var elapsed: Double { ended ? duration : player?.currentTime ?? 0 }
  var fraction: Double { duration > 0 ? elapsed / duration : pending }

  func stop() {
    watch = nil
    loadTask?.cancel()
    analysisTask?.cancel()
    progressTask?.cancel()
    player?.stop()
    player = nil
    source = nil
    ended = false
    pending = 0
    active = ""
    peaks = []
    loading = false
    playing = false
    problem = ""
  }

  func cycleRate() {
    rate = rate == 1 ? 1.5 : rate == 1.5 ? 2 : 1
    player?.rate = rate
  }

  func toggle(_ item: Obj, model: Model) {
    guard active == item.s("file") else { return load(item, model: model, at: 0) }
    if loading {
      stop()
    } else if playing {
      player?.pause()
      progressTask?.cancel()
      playing = false
    } else if player != nil {
      play()
    } else {
      load(item, model: model, at: 0)
    }
  }

  func skip(_ seconds: Double, item: Obj, model: Model) {
    guard active == item.s("file"), duration > 0 else { return }
    seek((elapsed + seconds) / duration, item: item, model: model)
  }

  func seek(_ fraction: Double, item: Obj, model: Model) {
    let ratio = max(0, min(1, fraction))
    if active != item.s("file") || (!loading && player == nil) {
      load(item, model: model, at: ratio)
    } else if loading {
      pending = ratio
      objectWillChange.send()
    } else if let player {
      if ratio >= 1 {
        player.pause()
        progressTask?.cancel()
        playing = false
      }
      ended = ratio >= 1
      player.currentTime = ratio * duration
      objectWillChange.send()
    }
  }

  private func play() {
    guard let player else { return }
    if ended { player.currentTime = 0 }
    ended = false
    player.rate = rate
    guard player.play() else {
      problem = "Не удалось запустить звук"
      self.player = nil
      return
    }
    problem = ""
    playing = true
    progressTask?.cancel()
    progressTask = Task {
      while !Task.isCancelled {
        try? await Task.sleep(for: .milliseconds(100))
        guard !Task.isCancelled else { return }
        if !player.isPlaying {
          ended = true
          playing = false
          return
        }
        objectWillChange.send()
      }
    }
  }

  private func load(_ item: Obj, model: Model, at ratio: Double) {
    stop()
    let id = item.s("file")
    source = item
    active = id
    watch = model.watchMedia(item, acrossRooms: true) { [weak self] in self?.stop() }
    pending = ratio
    loading = true
    loadTask = Task {
      do {
        let data = try await model.file(item, false)
        guard !Task.isCancelled, active == id else { return }
        let next = try AVAudioPlayer(data: data)
        next.enableRate = true
        guard next.duration.isFinite, next.duration > 0, next.prepareToPlay() else {
          throw Problem("Не удалось прочитать звук")
        }
        player = next
        next.currentTime = min(pending, 0.999) * next.duration
        loading = false
        play()
        let ext = (item.s("filename") as NSString).pathExtension.lowercased()
        guard ["wav", "mp3", "m4a", "aac", "mp4", "aiff", "caf", "flac"].contains(ext) else {
          return
        }
        let task = Task.detached(priority: .utility) { readPeaks(data, suffix: ext) }
        analysisTask = task
        let samples = await task.value
        if !Task.isCancelled && active == id { peaks = samples }
      } catch {
        guard !Task.isCancelled, active == id else { return }
        loading = false
        problem =
          error is URLError || error is Problem
          ? "Не удалось загрузить" : "Формат не поддерживается"
      }
    }
  }
}

struct MediaAudioCard: View {
  @EnvironmentObject private var m: Model
  @ObservedObject private var sound = MediaAudio.shared
  @State private var dragging: Double?
  @State private var hovering = false
  let item: Obj
  private var current: Bool { sound.active == item.s("file") }
  private var ratio: Double { dragging ?? (current ? sound.fraction : 0) }
  private var length: Double { current ? sound.duration : 0 }
  private var title: String {
    let file = item.s("filename")
    let name = (file as NSString).deletingPathExtension
    if name.lowercased().hasPrefix("голосовое")
      || (file.lowercased().hasSuffix(".m4a") && UUID(uuidString: name) != nil)
    {
      return "Голосовое сообщение"
    }
    return file
  }
  private var action: String {
    if current && sound.loading { return "Отменить загрузку" }
    if current && sound.playing { return "Приостановить" }
    return "Воспроизвести"
  }

  var body: some View {
    HStack(spacing: 11) {
      Button {
        sound.toggle(item, model: m)
      } label: {
        ZStack {
          Circle().fill(m.accent)
          if current && sound.loading {
            ProgressView().controlSize(.small).tint(Color.onAccent)
          } else {
            Image(systemName: current && sound.playing ? "pause.fill" : "play.fill")
              .font(.system(size: 16, weight: .semibold))
              .foregroundStyle(Color.onAccent)
              .offset(x: current && sound.playing ? 0 : 1)
          }
        }.frame(width: 40, height: 40).contentShape(Circle())
      }.help(action).accessibilityLabel(action)
      VStack(spacing: 3) {
        HStack(spacing: 6) {
          Text(title).font(.system(size: 13, weight: .semibold)).lineLimit(1).truncationMode(
            .middle)
          Spacer(minLength: 0)
          Button {
            m.download(item)
          } label: {
            Image(systemName: "arrow.down.to.line").font(.system(size: 12, weight: .semibold))
              .frame(width: 22, height: 20).contentShape(Rectangle())
          }.foregroundStyle(Color.muted).help("Сохранить оригинал").accessibilityLabel(
            "Сохранить оригинал")
        }
        seekBar
        HStack(spacing: 6) {
          Group {
            if current && !sound.problem.isEmpty {
              Text(sound.problem).foregroundStyle(Color.danger)
            } else if length > 0 {
              Text(mediaTime(length * ratio) + " / " + mediaTime(length)).monospacedDigit()
            } else {
              Text(current && sound.loading ? "Загрузка…" : mediaBytes(item))
            }
          }.font(.system(size: 11)).lineLimit(1).foregroundStyle(Color.muted)
          Spacer(minLength: 0)
          Button {
            sound.cycleRate()
          } label: {
            Text(sound.rate == 1 ? "1×" : sound.rate == 1.5 ? "1,5×" : "2×")
              .font(.system(size: 11, weight: .bold)).monospacedDigit().frame(width: 38, height: 18)
              .foregroundStyle(m.accent).background(m.accent.opacity(0.13), in: Capsule())
          }.help("Изменить скорость воспроизведения").accessibilityLabel("Скорость воспроизведения")
        }
      }
    }.padding(.leading, 12).padding(.trailing, 10).padding(.vertical, 9)
      .frame(minWidth: 210, idealWidth: 304, maxWidth: 332)
      .foregroundStyle(Color.text).background(Color.sidebar, in: RoundedRectangle(cornerRadius: 15))
      .overlay(RoundedRectangle(cornerRadius: 15).strokeBorder(Color.divider))
      .buttonStyle(.plain)
  }

  private var seekBar: some View {
    GeometryReader { size in
      let width = max(1, size.size.width)
      let progress = min(1, max(0, ratio))
      let bars = current ? sound.peaks : []
      let tint = m.accent
      Canvas { context, bounds in
        let middle = bounds.height / 2
        if bars.isEmpty {
          let rail = CGRect(x: 0, y: middle - 2, width: bounds.width, height: 4)
          context.fill(
            Path(roundedRect: rail, cornerRadius: 2), with: .color(Color.muted.opacity(0.28)))
          let amount = CGRect(x: 0, y: middle - 2, width: bounds.width * progress, height: 4)
          context.fill(Path(roundedRect: amount, cornerRadius: 2), with: .color(tint))
        } else {
          let count = min(bars.count, max(1, Int(bounds.width / 3.5)))
          let step = bounds.width / CGFloat(count)
          for i in 0..<count {
            let height = max(2, bars[i * bars.count / count] * (bounds.height - 2))
            let x = CGFloat(i) * step
            let rect = CGRect(x: x, y: middle - height / 2, width: step * 0.63, height: height)
            context.fill(
              Path(roundedRect: rect, cornerRadius: 2),
              with: .color(x < width * progress ? tint : Color.muted.opacity(0.45)))
          }
        }
        if hovering || dragging != nil || bars.isEmpty {
          let x = min(max(4, progress * width), width - 4)
          context.fill(
            Path(ellipseIn: CGRect(x: x - 4, y: middle - 4, width: 8, height: 8)),
            with: .color(tint))
        }
      }.contentShape(Rectangle()).onHover { hovering = $0 }
        .gesture(
          DragGesture(minimumDistance: 0).onChanged {
            dragging = max(0, min(1, $0.location.x / width))
          }.onEnded {
            sound.seek($0.location.x / width, item: item, model: m)
            dragging = nil
          })
    }.frame(height: 24).accessibilityElement().accessibilityLabel("Перемотка")
      .accessibilityValue(mediaTime(length * ratio) + " из " + mediaTime(length))
      .accessibilityAdjustableAction { direction in
        let step = 5 / max(length, 5)
        sound.seek(ratio + (direction == .increment ? step : -step), item: item, model: m)
      }
  }
}

struct FileCard: View {
  @EnvironmentObject var m: Model
  let item: Obj
  var body: some View {
    if item.s("mime").hasPrefix("audio/") {
      MediaAudioCard(item: item)
    } else if item.s("mime").hasPrefix("image/") {
      MediaPreview(item: item)
    } else if PlainDocument.readable(item) {
      HStack(spacing: 6) {
        Button {
          DocumentSession.open(item, model: m)
        } label: {
          HStack(spacing: 10) {
            Image(systemName: "doc.text").font(.system(size: 22)).foregroundStyle(m.accent)
            VStack(alignment: .leading, spacing: 3) {
              Text(verbatim: item.s("filename")).font(.system(size: 14, weight: .medium))
                .lineLimit(2).truncationMode(.middle)
              Text("Читать · " + mediaBytes(item)).font(.caption).foregroundStyle(Color.muted)
            }
          }.contentShape(Rectangle())
        }.accessibilityLabel("Читать · " + item.s("filename"))
        Icon("arrow.down.circle", "Скачать оригинал") { m.download(item) }
      }
    } else {
      Button {
        m.download(item)
      } label: {
        let tooLarge = PlainDocument.supportedName(item) && item.i("size") > PlainDocument.limit
        Label(item.s("filename") + " · " + mediaBytes(item) + (tooLarge ? " · Просмотр до 2 МБ" : ""),
          systemImage: "arrow.down.circle")
          .font(.system(size: 14)).lineLimit(2)
      }.help("Сохранить оригинал")
    }
  }
}
