import SwiftUI

struct Invite: View {
  @EnvironmentObject var m: Model
  @State private var verified = ""
  @State private var failed = false
  @State private var attempt = 0
  @State private var checking = ""

  private struct Check: Equatable {
    let address: String
    let account: String
    let connected: Bool
    let attempt: Int
  }

  var body: some View {
    let check = Check(address: m.base, account: m.me, connected: m.connected, attempt: attempt)
    let own = m.modal == "inviteDevice"
    let nick = m.user(m.me).s("nick")
    let include = own && m.includeNick && JoinAddress.validNickname(nick)
    let link = own ? JoinAddress.personal(check.address, nick: include ? nick : "") : check.address + "/"
    let label = include ? check.address + "/#link/" + nick : link
    let request = m.pendingLink
    let valid = !check.address.isEmpty && (check.connected || verified == check.address)
    VStack(spacing: own ? 9 : 12) {
      Picker(
        "Назначение ссылки",
        selection: Binding(get: { own }, set: { m.modal = $0 ? "inviteDevice" : "invite" })
      ) {
        Text("Новый участник").tag(false)
        Text("Моё устройство").tag(true)
      }.labelsHidden().pickerStyle(.segmented)
      if own && check.connected && !checking.isEmpty && checking != request?.id {
        Image(systemName: "clock").font(.system(size: 32)).foregroundStyle(Color.muted)
        Text("Запрос больше не активен").font(.headline)
        Text("Время вышло или на запрос уже ответили с другого устройства.")
          .multilineTextAlignment(.center).foregroundStyle(Color.muted)
        Button(request == nil ? "Вернуться к подключению" : "Показать следующий запрос") {
          checking = request?.id ?? ""
        }.foregroundStyle(m.accent)
      } else if own, let request, check.connected {
        DeviceApproval(ticket: request).id(request.id)
      } else if valid {
        Image(nsImage: qr(link)).resizable().interpolation(.none)
          .frame(width: own ? 165 : 190, height: own ? 165 : 190).padding(own ? 22 : 26)
          .background(.white, in: RoundedRectangle(cornerRadius: 19))
          .accessibilityLabel("QR для входа")
        if own, JoinAddress.validNickname(nick) {
          Toggle("Добавить @"+nick+" в QR и ссылку", isOn: $m.includeNick)
            .toggleStyle(.checkbox).font(.system(size: 13,weight: .medium)).lineLimit(1)
            .help("Ник будет виден при просмотре QR и ссылки. Вход потребует подтверждения.")
        }
        Text(
          own
            ? (include
              ? "Ник будет виден в ссылке. Откройте её в той же сети и сверьте коды."
              : "На втором устройстве в той же сети откройте ссылку, введите свой ник и сверьте коды.")
            : "В той же сети отсканируйте QR или откройте ссылку в браузере. Сверьте код с организатором."
        )
        .font(.system(size: 13)).foregroundStyle(Color.muted)
        .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
        VStack(spacing: 9) {
          Text(label).font(.system(size: 13, design: .monospaced)).textSelection(.enabled)
            .lineLimit(2).minimumScaleFactor(0.86)
            .multilineTextAlignment(.center)
          Button {
            copyText(link)
            m.hint("Ссылка скопирована")
          } label: {
            Label("Копировать ссылку", systemImage: "doc.on.doc")
              .font(.system(size: 14, weight: .semibold))
              .foregroundStyle(Color.onAccent)
              .frame(maxWidth: .infinity, minHeight: 38)
              .background(m.accent, in: RoundedRectangle(cornerRadius: 12))
          }.buttonStyle(.plain)
        }
        if !check.connected {
          Label("Ссылка работает. Чат переподключается", systemImage: "checkmark.circle")
            .foregroundStyle(Color.muted).font(.system(size: 12))
        }
      } else if failed {
        Image(systemName: "wifi.slash").font(.system(size: 30)).foregroundStyle(Color.muted)
        Text("Не удалось проверить адрес").font(.system(size: 16, weight: .semibold))
        Text("Проверьте, запущен ли сервер на Mac и подключены ли оба устройства к одной сети.")
          .multilineTextAlignment(.center).foregroundStyle(Color.muted)
        Button("Проверить ещё раз") {
          failed = false
          attempt += 1
        }.foregroundStyle(m.accent)
      } else {
        ProgressView().controlSize(.small)
        Text("Проверяем ссылку…").foregroundStyle(Color.muted)
      }
    }
    .frame(maxWidth: .infinity)
    // Keep a request pinned until reviewed, even if a second request
    // arrives and a different device dismisses the first one.
    .onChange(of: own ? request?.id : nil, initial: true) { _, new in
      if !own { checking = "" } else if checking.isEmpty && check.connected { checking = new ?? "" }
    }
    .onChange(of: check.connected) { _, online in
      if online && own && checking.isEmpty { checking = request?.id ?? "" }
    }
    .onChange(of: own) { _, selected in
      if !selected { checking = "" }
    }
    .task(id: check) {
      verified = ""
      failed = false
      guard !check.connected else { return }
      while !Task.isCancelled {
        let ready = await m.confirmInvitation(check.address)
        guard !Task.isCancelled else { return }
        verified = ready ? check.address : ""
        failed = !ready
        do { try await Task.sleep(for: .seconds(6)) } catch { return }
      }
    }
  }
}

private struct DeviceApproval: View {
  @EnvironmentObject var m: Model
  let ticket: Obj
  @State private var busy = false
  var body: some View {
    VStack(spacing: 14) {
      Image(systemName: "laptopcomputer.and.iphone").font(.system(size: 36)).foregroundStyle(
        m.accent)
      Text("Сверьте код на обоих устройствах").font(.headline)
      Text(ticket.s("code")).font(.system(size: 32, weight: .semibold, design: .monospaced))
        .padding(.horizontal, 20).padding(.vertical, 12)
        .background(m.accent.opacity(0.12), in: RoundedRectangle(cornerRadius: 14))
      Text(ticket.s("device") + " · @" + ticket.s("nick")).foregroundStyle(Color.muted)
      Text("Если вы не запрашивали вход или коды отличаются, отклоните запрос.")
        .font(.system(size: 13)).multilineTextAlignment(.center).foregroundStyle(Color.muted)
      Button {
        decide(true)
      } label: {
        Text("Подтвердить привязку")
          .font(.system(size: 14, weight: .semibold))
          .foregroundStyle(Color.onAccent)
          .frame(maxWidth: .infinity, minHeight: 38)
          .background(m.accent, in: RoundedRectangle(cornerRadius: 12))
      }.buttonStyle(.plain)
      Button("Отклонить запрос") { decide(false) }.foregroundStyle(Color.danger)
    }.disabled(busy)
  }
  private func decide(_ approve: Bool) {
    guard !busy else { return }
    busy = true
    Task {
      defer { busy = false }
      do { try await m.decideDevice(ticket, approve: approve) } catch { m.hint(m.describe(error)) }
    }
  }
}

extension Model {
  var pendingLink: Obj? {
    state.list("tickets").first {
      // Servers before the link field distinguished these requests by label.
      let legacy = $0["link"] == nil && $0.s("device").hasPrefix("Привязка · ")
      return ($0.b("link") || legacy) && !$0.b("assisted") && !$0.s("code").isEmpty
    }
  }

  func decideDevice(_ ticket: Obj, approve: Bool) async throws {
    guard connected, let request = pendingLink, request.id == ticket.id,
      request.s("code") == ticket.s("code")
    else { throw Problem("Запрос уже изменился. Сверьте код ещё раз.") }
    _ = try await api(approve ? "approve" : "deny", ["id": ticket.id])
    sync()
    if modal == "inviteDevice" { modal = "" }
    hint(approve ? "Привязка подтверждена" : "Запрос отклонён")
  }
}
