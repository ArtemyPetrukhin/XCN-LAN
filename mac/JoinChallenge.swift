import SwiftUI

@MainActor final class JoinChallenge: ObservableObject {
  enum Phase { case waiting, offline, stopping, retry, issued }
  private let key: String
  private let attempt = (UUID().uuidString + UUID().uuidString).replacingOccurrences(
    of: "-", with: "")
  let code: String, canCancel: Bool, assisted: Bool
  @Published private(set) var end: Date
  @Published private(set) var phase = Phase.waiting
  private var pause: Task<Void, Never>?

  init(_ info: Obj) {
    key = info.s("key")
    code = info.s("code")
    assisted = info.b("assisted")
    canCancel = info.b("canCancel")
    end = Date().addingTimeInterval(TimeInterval(info["expiresIn"] as? Int ?? 180))
  }

  func cancel() {
    phase = phase == .issued ? .waiting : .stopping
    // Wake the timer, never abort a request that could have issued a session.
    pause?.cancel()
  }

  func result(_ model: Model) async throws -> Obj? {
    while model.challenge === self && model.page == "claim" {
      if end <= Date() { throw Problem("Время вышло. Запросите новый код.") }
      if phase == .stopping {
        if !canCancel { return nil }
        do {
          let result = try await model.api("cancelJoin", ["key": key, "attempt": attempt])
          if !result.b("issued") { return nil }
          phase = .issued
        } catch is CancellationError { throw CancellationError() } catch { phase = .retry }
      }
      let delay = Task<Void, Never> { try? await Task.sleep(for: .seconds(1)) }
      pause = delay
      await delay.value
      pause = nil
      guard model.challenge === self, model.page == "claim", phase != .stopping, phase != .retry,
        phase != .issued,
        end > Date()
      else { continue }
      do {
        let response = try await model.api("claim", ["key": key, "attempt": attempt])
        if response.b("ok") {
          #if QA
            try await model.inspectResponse?("claimIssued")
          #endif
          return response
        }
        guard response.b("waiting") else { throw Problem("Неверный ответ сервера") }
        if let expires = response["expiresIn"] as? Int {
          end = min(end, Date().addingTimeInterval(TimeInterval(expires)))
        }
        if phase != .stopping { phase = .waiting }
      } catch is URLError {
        if phase != .stopping { phase = .offline }
      }
    }
    throw CancellationError()
  }
}

struct JoinChallengeView: View {
  @EnvironmentObject var m: Model
  @ObservedObject var request: JoinChallenge
  let link: Bool, personal: Bool
  var body: some View {
    Group {
      Text(request.assisted ? "Вернуть доступ" : "Сверьте код").font(.title.bold())
      Text(request.code).font(.system(size: 40, weight: .bold, design: .monospaced))
      TimelineView(.periodic(from: Date(), by: 1)) { context in
        let left = max(0, Int(ceil(request.end.timeIntervalSince(context.date))))
        Label(
          "Код действует ещё " + String(format: "%d:%02d", left / 60, left % 60),
          systemImage: "clock"
        )
        .font(.system(size: 13, weight: .medium)).monospacedDigit().foregroundStyle(m.accent)
        .padding(.horizontal, 12).padding(.vertical, 6).background(
          m.accent.opacity(0.11), in: Capsule())
      }
      Text(
        request.assisted
          ? "Лично покажите код организатору. Он введёт его на своём Mac. После входа остальные сеансы завершатся."
          : personal
            ? "Подтвердите привязку на своём устройстве."
            : "Попросите организатора подтвердить вход."
      )
      .multilineTextAlignment(.center).foregroundStyle(Color.muted)
      if !link { Text("Хрен кто зайдёт без спроса.").font(.callout) }
      if !request.canCancel {
        Text("На этом сервере заявка останется до истечения срока кода.").foregroundStyle(
          Color.muted
        ).multilineTextAlignment(.center)
      }
      if request.phase == .offline { Text("Нет связи. Проверим снова автоматически.") }
      if request.phase == .retry {
        Text("Нет ответа от сервера. Вход приостановлен. Повторите отмену.").multilineTextAlignment(
          .center)
      }
      if request.phase == .issued {
        Text(
          "Вход уже подтверждён. Завершите подключение и при необходимости выйдите в настройках."
        ).multilineTextAlignment(.center)
      }
      Big(
        request.phase == .issued
          ? "Завершить вход"
          : request.phase == .stopping
            ? "Отменяем…"
            : request.phase == .retry
              ? "Повторить отмену" : request.canCancel ? "Отменить заявку" : "Назад", true
      ) { request.cancel() }.disabled(request.phase == .stopping)
    }
  }
}
