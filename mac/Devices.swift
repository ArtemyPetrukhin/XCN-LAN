import SwiftUI

extension Model {
  var otherSessions: [Obj] {
    state.list("devices").filter {
      $0.s("uid") == me && !$0.b("host") && $0.id != state.s("device")
    }
  }
  func setDeviceName(_ device: Obj, name: String) async throws {
    guard device.s("uid") == me,
      let current = state.list("devices").first(where: { $0.id == device.id }),
      current.s("alias") == device.s("alias")
    else { throw Problem("Список устройств изменился. Откройте его заново.") }
    _ = try await api("deviceName", ["id": device.id, "name": name, "previous": device.s("alias")])
    sync()
  }
  func disconnectDevices(_ devices: [Obj]) async throws {
    let ids = devices.map(\.id)
    guard !ids.isEmpty && Set(ids) == Set(otherSessions.map(\.id)) else {
      throw Problem("Список устройств изменился. Проверьте его ещё раз.")
    }
    _ = try await api("revokeOthers", ["ids": ids])
    sync()
    hint("Другие сеансы завершены")
  }
}

private func deviceType(_ d: Obj) -> String {
  let label = d.s("label")
  for prefix in ["Привязка · ", "Восстановление · ", "Возврат доступа · "]
  where label.hasPrefix(prefix) {
    return String(label.dropFirst(prefix.count))
  }
  return label.isEmpty ? "Браузер" : label
}

private func deviceTitle(_ d: Obj) -> String {
  d.s("alias").isEmpty ? deviceType(d) : d.s("alias")
}

struct DeviceSettings: View {
  @EnvironmentObject var m: Model
  @State private var recovery = ""
  @State private var pending = false
  @State private var query = ""
  private var devices: [Obj] { m.state.list("devices") }
  var body: some View {
    let mine = devices.filter { $0.s("uid") == m.me }
    let others = mine.filter { $0.id != m.state.s("device") }
    let members = devices.filter { $0.s("uid") != m.me }
    VStack(alignment: .leading, spacing: 20) {
      VStack(alignment: .leading, spacing: 8) {
        Button {
          m.modal = "inviteDevice"
        } label: {
          HStack(spacing: 12) {
            Image(systemName: "qrcode").font(.system(size: 21)).frame(width: 36, height: 36)
              .foregroundStyle(Color.onAccent).background(
                m.accent, in: RoundedRectangle(cornerRadius: 11))
            Text("Подключить устройство").font(.system(size: 15, weight: .semibold))
            Spacer()
            Image(systemName: "arrow.right").foregroundStyle(Color.muted)
          }.padding(12).background(Color.surface, in: RoundedRectangle(cornerRadius: 16))
            .contentShape(Rectangle())
        }
        Text("Отсканируйте QR-код на втором устройстве и сверьте коды.")
          .font(.system(size: 13)).foregroundStyle(Color.muted)
      }
      rows("Это устройство", mine.filter { $0.id == m.state.s("device") })
      if !others.isEmpty {
        VStack(alignment: .leading, spacing: 10) {
          rows("Другие устройства", others, showCount: true)
          if m.state.i("deviceAPI") > 0 && !m.otherSessions.isEmpty {
            Button(action: endOthers) {
              Label("Завершить другие сеансы", systemImage: "rectangle.portrait.and.arrow.right")
                .font(.system(size: 14, weight: .medium)).frame(maxWidth: .infinity, minHeight: 32)
                .contentShape(Rectangle())
            }.foregroundStyle(Color.danger)
          }
        }
      }
      if m.me != m.state.s("owner") { recoveryView }
      if !members.isEmpty {
        let filter = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let matches = members.filter { d in
          let user = m.user(d.s("uid"))
          let text = user.s("name") + " @" + user.s("nick") + " " + deviceType(d)
          return filter.isEmpty || text.localizedCaseInsensitiveContains(filter)
        }
        VStack(alignment: .leading, spacing: 9) {
          header("Устройства участников", members.count)
          if members.count > 5 || !query.isEmpty {
            TextField("Имя или @ник", text: $query).field()
          }
          if matches.isEmpty {
            Text("Нет подходящих устройств").foregroundStyle(Color.muted)
          } else {
            rows("", matches)
          }
        }
      }
    }.frame(maxWidth: 660, alignment: .leading)
  }

  private func header(_ text: String, _ count: Int = 0) -> some View {
    HStack(spacing: 7) {
      Text(text).font(.system(size: 14, weight: .semibold))
      if count > 0 { Text(String(count)).font(.system(size: 12)).foregroundStyle(Color.muted) }
    }
  }
  private func rows(_ text: String, _ items: [Obj], showCount: Bool = false) -> some View {
    VStack(alignment: .leading, spacing: 9) {
      if !text.isEmpty { header(text, showCount ? items.count : 0) }
      VStack(spacing: 0) {
        ForEach(items, id: \.id) { d in
          if d.id != items.first?.id { Color.divider.frame(height: 1) }
          SessionRow(device: d)
        }
      }.background(Color.surface, in: RoundedRectangle(cornerRadius: 16))
    }
  }

  private func endOthers() {
    let snapshot = m.otherSessions
    guard
      confirm(
        "Завершить другие сеансы?",
        "Отключатся ваши устройства (\(snapshot.count)). Текущий сеанс и Mac с сервером останутся в сети. Запросы привязки придётся отправить заново."
      )
    else { return }
    Task {
      do { try await m.disconnectDevices(snapshot) } catch { m.hint(m.describe(error)) }
    }
  }
  private var recoveryView: some View {
    VStack(alignment: .leading, spacing: 10) {
      header("Если потеряете доступ")
      Text(
        "Сохраните одноразовый код на случай, если выйдете на всех устройствах. Новый код заменяет предыдущий."
      )
      .font(.system(size: 13)).foregroundStyle(Color.muted)
      if recovery.isEmpty {
        Button {
          guard
            confirm(
              "Создать код восстановления?",
              "Предыдущий код перестанет действовать. Сохраните новый код в месте, доступном только вам."
            )
          else { return }
          pending = true
          Task {
            defer { pending = false }
            do { recovery = try await m.api("recovery").s("recovery") } catch {
              m.hint(m.describe(error))
            }
          }
        } label: {
          Label("Получить код восстановления", systemImage: "key")
            .font(.system(size: 14, weight: .medium))
        }.foregroundStyle(m.accent).disabled(pending)
      } else {
        Text(recovery).textSelection(.enabled).font(.system(size: 14, design: .monospaced))
        HStack {
          Button("Копировать код") {
            copyText(recovery)
            m.hint("Код скопирован")
          }.foregroundStyle(m.accent)
          Spacer()
          Button("Скрыть") { recovery = "" }.foregroundStyle(Color.muted)
        }
      }
    }
  }
}

private struct SessionRow: View {
  @EnvironmentObject var m: Model
  let device: Obj
  @State private var original: Obj?
  @State private var value = ""
  @State private var busy = false
  @FocusState private var focused: Bool
  private var mine: Bool { device.s("uid") == m.me }
  private var current: Bool { device.id == m.state.s("device") }
  private var symbol: String {
    let name = deviceType(device)
    if device.b("host") { return "server.rack" }
    if name.contains("iPad") { return "ipad" }
    if name.contains("Android") || name.contains("iPhone") { return "iphone" }
    if ["Windows", "ChromeOS", "Linux"].contains(where: { name.contains($0) }) {
      return "desktopcomputer"
    }
    return "laptopcomputer"
  }
  private var label: String {
    let title = deviceTitle(device)
    if m.state.list("devices").contains(where: { d in
      d.id != device.id && d.s("uid") == device.s("uid") && title == deviceTitle(d)
    }) {
      return title + " · № " + device.id.suffix(5).uppercased()
    }
    return title
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 12) {
        Image(systemName: symbol).font(.system(size: 18))
          .frame(width: 36, height: 36)
          .foregroundStyle(current ? m.accent : Color.muted)
          .background(
            current ? m.accent.opacity(0.14) : Color.selected,
            in: RoundedRectangle(cornerRadius: 11))
        VStack(alignment: .leading, spacing: 3) {
          Text(label).font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.text)
          if !mine {
            let u = m.user(device.s("uid"))
            Text(u.s("name") + " · @" + u.s("nick"))
          }
          if !device.s("alias").isEmpty { Text(deviceType(device)) }
          if mine && m.connected && device["online"] != nil
            || (!device.b("host") && device.i("expires") > 0)
          {
            ViewThatFits(in: .horizontal) {
              HStack(spacing: 10) {
                presence
                expiry
              }
              VStack(alignment: .leading, spacing: 3) {
                presence
                expiry
              }
            }
          }
        }.font(.system(size: 12)).foregroundStyle(Color.muted)
          .frame(maxWidth: .infinity, alignment: .leading).fixedSize(
            horizontal: false, vertical: true)
        if !device.b("host") {
          HStack(spacing: 4) {
            if mine && m.state.i("deviceAPI") > 0 {
              Icon("pencil", "Изменить название · " + label) {
                original = device
                value = device.s("alias")
                focused = true
              }.foregroundStyle(Color.muted).disabled(busy)
            }
            Icon(
              current ? "rectangle.portrait.and.arrow.right" : "power",
              (current ? "Выйти · " : "Отключить · ") + label, disconnect
            )
            .foregroundStyle(Color.danger)
          }
        }
      }
      if let original { editor(original) }
    }.padding(12)
  }
  @ViewBuilder private var presence: some View {
    if mine && m.connected && device["online"] != nil {
      HStack(spacing: 5) {
        if device.b("online") || current {
          Circle().fill(Color.green).frame(width: 6, height: 6)
          Text("В сети")
        } else {
          Text("Не в сети")
        }
      }
    }
  }
  @ViewBuilder private var expiry: some View {
    if !device.b("host") && device.i("expires") > 0 {
      let date = Date(timeIntervalSince1970: TimeInterval(device.i("expires")))
      let format = Date.FormatStyle(
        date: .abbreviated, time: .omitted, locale: Locale(identifier: "ru_RU"))
      Text("До " + date.formatted(format))
    }
  }
  private func editor(_ saved: Obj) -> some View {
    let cleaned = value.trimmingCharacters(in: .whitespacesAndNewlines)
    let count = cleaned.unicodeScalars.count
    let changed = device.s("alias") != saved.s("alias")
    let available = !busy && !changed && count <= 40 && cleaned != saved.s("alias")
    return VStack(alignment: .leading, spacing: 10) {
      TextField("Например, Рабочий ноутбук", text: $value)
        .textFieldStyle(.roundedBorder).focused($focused)
        .disabled(changed || busy).onSubmit { if available { apply(saved, cleaned) } }
        .onExitCommand { original = nil }
      HStack {
        if changed {
          Text("Название уже изменилось. Откройте его заново.")
        } else {
          Text("Подпись видна только вам.")
        }
        Spacer()
        Text("\(count) / 40").foregroundStyle(count > 40 ? Color.danger : Color.muted)
      }.font(.system(size: 12)).foregroundStyle(Color.muted)
      HStack(spacing: 16) {
        if !saved.s("alias").isEmpty && !changed {
          Button("Убрать подпись") { apply(saved, "") }.disabled(busy).foregroundStyle(m.accent)
        }
        Spacer()
        Button("Отмена") { original = nil }.foregroundStyle(Color.muted)
        Button("Сохранить") { apply(saved, cleaned) }.bold().foregroundStyle(m.accent).disabled(
          !available)
      }.font(.system(size: 13))
    }
  }
  private func apply(_ saved: Obj, _ name: String) {
    guard !busy else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        try await m.setDeviceName(saved, name: name)
        original = nil
      } catch { m.hint(m.describe(error)) }
    }
  }
  private func disconnect() {
    if current {
      if !m.hosting
        && confirm(
          "Выйти на этом устройстве?",
          m.withMediaWarning(
            label
              + ". Черновики и очередь на этом Mac будут удалены. Для повторного входа потребуется другое устройство, код восстановления или помощь организатора."
          ))
      {
        m.logout()
      }
    } else {
      let title = (mine ? "" : m.user(device.s("uid")).s("name") + " · ") + label
      if confirm(
        "Отключить устройство?",
        title
          + ". Все вкладки этого сеанса выйдут из ХСН. Для нового входа понадобится подтверждение.")
      {
        m.action("revoke", ["id": device.id])
      }
    }
  }
}
