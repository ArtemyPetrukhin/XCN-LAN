import AVFoundation
import SwiftUI
import UniformTypeIdentifiers

@MainActor final class VoiceCapture: ObservableObject {
  enum Phase { case permission, recording, paused, preview, denied }
  let selection: UploadSelection
  let url: URL
  private weak var model: Model?
  @Published private(set) var phase: Phase = .permission
  @Published private(set) var seconds: TimeInterval = 0
  @Published private(set) var playing = false
  @Published private(set) var level = [Double]()
  private var player: AVAudioPlayer?
  private var recorder: AVAudioRecorder?
  private var clock: Task<Void, Never>?
  private var permission: Task<Void, Never>?
  private var sizeCheck = 0
  var duration: TimeInterval { player?.duration ?? 0 }
  var position: TimeInterval { player?.currentTime ?? 0 }
  func seek(_ value: TimeInterval) {
    guard let player else { return }
    player.currentTime = min(player.duration, max(0, value))
    seconds = player.currentTime
  }

  init(model: Model) {
    self.model = model
    url = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString).appendingPathExtension("m4a")
    selection = UploadSelection(url, model: model, temporaryName: "Голосовое.m4a")
  }

  func request(_ authorize: @escaping @MainActor () async -> Bool) {
    permission = Task { [weak self] in
      let allowed = await authorize()
      guard let self, !Task.isCancelled, let m = self.model, m.recording === self,
        self.selection.valid(in: m), self.selection.key == m.draftKey, !m.readOnly
      else { return }
      guard allowed else {
        self.phase = .denied
        return
      }
      guard NSApp.isActive else {
        m.cancelVoice()
        return
      }
      do {
        let next = try AVAudioRecorder(
          url: self.url,
          settings: [
            AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100,
            AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 96000,
          ])
        self.recorder = next
        next.isMeteringEnabled = true
        guard next.record() else { throw Problem("Микрофон недоступен") }
        self.phase = .recording
        self.observe()
      } catch {
        m.cancelVoice()
        m.hint(error.localizedDescription)
      }
    }
  }
  private func observe() {
    clock?.cancel()
    clock = Task { [weak self] in
      while !Task.isCancelled {
        try? await Task.sleep(for: .milliseconds(100))
        guard !Task.isCancelled, let self else { return }
        if let recorder = self.recorder, self.phase == .recording {
          guard recorder.isRecording else {
            self.preparePreview()
            return
          }
          self.seconds = recorder.currentTime
          if Int(self.seconds) >= self.sizeCheck + 5 {
            self.sizeCheck = Int(self.seconds)
            if let bytes = try? recorder.url.resourceValues(forKeys: [.fileSizeKey]).fileSize,
              bytes >= 48 * 1024 * 1024
            {
              self.preparePreview()
              self.model?.hint("Запись остановлена перед лимитом 50 МБ")
              return
            }
          }
          recorder.updateMeters()
          self.level =
            Array(self.level.suffix(39)) + [
              min(1, max(0, (Double(recorder.averagePower(forChannel: 0)) + 52) / 52))
            ]
        } else if let player = self.player, self.playing {
          self.seconds = player.currentTime
          if !player.isPlaying {
            self.playing = false
            player.currentTime = 0
            self.seconds = player.duration
            return
          }
        } else {
          return
        }
      }
    }
  }
  func toggle() {
    guard let recorder else { return }
    if phase == .recording {
      recorder.pause()
      phase = .paused
    } else if phase == .paused {
      MediaAudio.shared.stop()
      if recorder.record() {
        phase = .recording
        observe()
      } else {
        preparePreview()
      }
    }
  }
  func preparePreview() {
    clock?.cancel()
    recorder?.stop()
    recorder = nil
    do {
      let next = try AVAudioPlayer(contentsOf: url)
      guard next.duration > 0, next.prepareToPlay() else { throw Problem("Запись пустая") }
      player = next
      seconds = next.duration
      phase = .preview
    } catch {
      model?.cancelVoice()
      model?.hint("Не удалось прочитать запись. Попробуйте ещё раз.")
    }
  }
  func listen() {
    guard let player else { return }
    if playing {
      player.pause()
      playing = false
    } else {
      MediaAudio.shared.stop()
      #if QA
        player.volume = 0
      #endif
      playing = player.play()
      if playing { observe() } else { model?.hint("Не удалось воспроизвести запись") }
    }
  }
  func background() {
    if recorder != nil { preparePreview() }
    if playing {
      player?.pause()
      playing = false
    }
  }
  func close(keepFile: Bool) {
    permission?.cancel()
    clock?.cancel()
    player?.stop()
    recorder?.stop()
    player = nil
    recorder = nil
    if !keepFile { selection.cleanup() }
  }
  func send() {
    guard let model, model.recording === self, phase != .permission, phase != .denied else {
      return
    }
    close(keepFile: true)
    model.recording = nil
    model.beginUpload(selection)
    model.composerFocus += 1
  }
}

extension Model {
  func chooseAudio() {
    let key = draftKey
    let device = state.s("device")
    let panel = NSOpenPanel()
    panel.allowedContentTypes = [.audio]
    panel.prompt = "Выбрать"
    guard panel.runModal() == .OK, let url = panel.url,
      key == draftKey, device == state.s("device")
    else { return }
    upload(url)
  }
  func startVoice() {
    guard recording == nil, transferHere == nil, !readOnly, !room.isEmpty else {
      return
    }
    MediaAudio.shared.stop()
    guard base.hasPrefix("https:") else {
      chooseAudio()
      return
    }
    let voice = VoiceCapture(model: self)
    recording = voice
    voice.request { await AVAudioApplication.requestRecordPermission() }
  }
  func cancelVoice() {
    guard let voice = recording else { return }
    voice.close(keepFile: false)
    recording = nil
    composerFocus += 1
  }
}

struct VoiceControls: View {
  @EnvironmentObject var m: Model
  @ObservedObject var voice: VoiceCapture
  private var label: String {
    switch voice.phase {
    case .permission: return "Запрашиваем доступ к микрофону…"
    case .recording: return "Запись"
    case .paused: return "Пауза"
    case .preview: return "Прослушивание"
    case .denied: return "Микрофон недоступен"
    }
  }
  var body: some View {
    HStack(spacing: 10) {
      Icon("trash", "Отменить запись") { m.cancelVoice() }.foregroundStyle(Color.danger)
      if voice.phase == .permission || voice.phase == .denied {
        Text(label).font(.callout).foregroundStyle(Color.muted)
        Spacer()
        if voice.phase == .denied {
          Button("Выбрать аудиофайл") {
            m.cancelVoice()
            m.chooseAudio()
          }.foregroundStyle(m.accent)
        }
      } else {
        VStack(alignment: .leading, spacing: 1) {
          let value = Int(voice.phase == .preview ? voice.position : voice.seconds)
          let duration = Int(voice.duration.rounded())
          let total =
            voice.phase == .preview
            ? String(format: " / %d:%02d", duration / 60, duration % 60) : ""
          Text(String(format: "%d:%02d", value / 60, value % 60) + total)
            .font(.system(size: 14, weight: .medium).monospacedDigit())
          Text(label).font(.system(size: 11)).foregroundStyle(Color.muted)
        }
        if voice.phase == .preview {
          Slider(
            value: Binding(get: { voice.position }, set: { voice.seek($0) }),
            in: 0...max(0.01, voice.duration)
          ).tint(m.accent)
            .accessibilityLabel("Перемотать запись")
          Icon(
            voice.playing ? "pause.fill" : "play.fill",
            voice.playing ? "Пауза прослушивания" : "Прослушать запись"
          ) { voice.listen() }
        } else {
          GeometryReader { geometry in
            let count = Int(max(1, min(40, geometry.size.width / 5)))
            HStack(spacing: 2) {
              ForEach(0..<count, id: \.self) { index in
                let offset = voice.level.count - count + index
                let power = offset >= 0 ? voice.level[offset] : 0
                Capsule().fill(m.accent.opacity(offset >= 0 ? 0.95 : 0.3))
                  .frame(width: 3, height: 3 + 23 * power)
              }
            }.frame(maxWidth: .infinity, maxHeight: .infinity)
          }.frame(height: 28).accessibilityHidden(true)
          let paused = voice.phase == .paused
          Icon(paused ? "play" : "pause", paused ? "Продолжить запись" : "Приостановить запись") {
            voice.toggle()
          }
          Icon("stop", "Остановить и прослушать") { voice.preparePreview() }
        }
        Icon("arrow.up", "Отправить запись") { voice.send() }
          .background(m.accent, in: Circle()).foregroundStyle(Color.onAccent)
      }
    }.padding(5).background(Color.surface, in: Capsule())
  }
}
