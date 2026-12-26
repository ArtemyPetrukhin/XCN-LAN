import SwiftUI

struct HostSetup: View {
  @EnvironmentObject private var model: Model
  @Binding var space: String
  @Binding var name: String
  @Binding var nick: String
  @State private var problem = ""
  private var new: Bool { !model.exists }
  private var available: Bool { model.adapters.contains { $0.id == model.netID } }

  var body: some View {
    VStack(spacing: 15) {
      Text(new ? "Новое пространство" : "Запуск пространства")
        .font(.system(size: 26, weight: .bold))
      if new {
        VStack(spacing: 9) {
          input("Название пространства", "bubble.left.and.bubble.right", $space)
          HStack(spacing: 9) {
            input("Ваше имя", "person", $name)
            input("Ник", "at", $nick)
          }
        }
      }
      network
      access
      HStack {
        Image(systemName: "moon").frame(width: 17).foregroundStyle(Color.muted)
        Text("Не давать Mac засыпать во время встречи")
        Spacer()
        Toggle("Не давать Mac засыпать", isOn: $model.prevent).labelsHidden().toggleStyle(.switch)
      }.padding(.horizontal, 5)
      if !problem.isEmpty {
        Label(problem, systemImage: "exclamationmark.circle")
          .font(.callout).foregroundStyle(Color.danger)
      }
      Big(model.working ? "Запускаем…" : new ? "Создать пространство" : "Запустить") { start() }
      Button("Проверить и восстановить копию отдельно") { model.backup(true) }
        .font(.system(size: 13, weight: .medium)).foregroundStyle(Color.muted)
    }.disabled(model.working)
      .onChange(of: model.pilot) { problem = "" }
  }

  private func input(_ title: String, _ icon: String, _ binding: Binding<String>) -> some View {
    HStack(spacing: 9) {
      Image(systemName: icon).frame(width: 19).foregroundStyle(Color.muted)
      TextField(title, text: binding).textFieldStyle(.plain).accessibilityLabel(title)
        .onChange(of: binding.wrappedValue) { problem = "" }
    }.padding(.horizontal, 13).frame(height: 41)
      .background(Color.surface, in: RoundedRectangle(cornerRadius: 12))
  }

  private var network: some View {
    VStack(alignment: .leading, spacing: 7) {
      HStack {
        Text("Сеть для участников").fontWeight(.semibold)
        Spacer()
        Text("Порт").frame(width: 82, alignment: .leading).foregroundStyle(Color.muted)
      }.font(.system(size: 13)).padding(.horizontal, 3)
      HStack(spacing: 9) {
        HStack(spacing: 5) {
          Image(systemName: "network").frame(width: 18).foregroundStyle(Color.muted)
          Menu {
            ForEach(model.adapters) { adapter in
              Button {
                model.netID = adapter.id
                problem = ""
              } label: {
                if adapter.id == model.netID { Label(adapter.label, systemImage: "checkmark") }
                else { Text(adapter.label) }
              }
            }
          } label: {
            HStack {
              Text(model.adapters.first { $0.id == model.netID }?.label ?? "Выберите сеть")
                .lineLimit(1).truncationMode(.middle)
              Spacer()
              Image(systemName: "chevron.up.chevron.down").font(.caption.weight(.medium))
                .foregroundStyle(Color.muted)
            }.contentShape(Rectangle())
          }.menuStyle(.borderlessButton).menuIndicator(.hidden)
            .frame(maxWidth: .infinity, alignment: .leading)
            .disabled(model.adapters.isEmpty).help("Сеть для участников")
          Icon("arrow.clockwise", "Обновить сети") {
            model.refreshAdapters()
            problem = ""
          }
        }.padding(.leading, 13).padding(.trailing, 5)
          .frame(maxWidth: .infinity, minHeight: 41, maxHeight: 41)
          .background(Color.surface, in: RoundedRectangle(cornerRadius: 12))
        TextField("Порт", text: $model.port).field().frame(width: 85)
          .accessibilityLabel("Порт").onChange(of: model.port) { problem = "" }
      }
      if model.adapters.isEmpty {
        Text("Подключите Wi-Fi или Ethernet с частным IPv4 и обновите список.")
          .font(.callout).foregroundStyle(Color.danger)
      }
    }
  }

  private var access: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 10) {
        Image(systemName: model.pilot ? "lock.open" : "lock").frame(width: 17)
          .foregroundStyle(model.pilot ? Color.danger : model.accent)
        Text("Разрешить тестовый HTTP").fontWeight(.medium)
        Spacer()
        Toggle("Разрешить тестовый HTTP в доверенной сети", isOn: $model.pilot)
          .toggleStyle(.switch).labelsHidden()
      }
      if model.pilot {
        VStack(alignment: .leading, spacing: 4) {
          Text("Тестовая сеть · без шифрования").fontWeight(.semibold).foregroundStyle(Color.danger)
          Text("Данные и сессии могут быть перехвачены. Используйте изолированную сеть и тестовые данные.")
            .foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true)
        }.font(.system(size: 13))
      } else {
        Text("Для HTTPS нужно имя сервера из сертификата. Все устройства должны доверять этому сертификату.")
          .font(.system(size: 13)).foregroundStyle(Color.muted)
          .fixedSize(horizontal: false, vertical: true)
        TextField("Имя узла TLS", text: $model.domain).textFieldStyle(.plain)
          .padding(.horizontal, 11).frame(height: 36)
          .background(Color.canvas.opacity(0.66), in: RoundedRectangle(cornerRadius: 10))
          .onChange(of: model.domain) { problem = "" }
        HStack(spacing: 10) {
          choose("Сертификат PEM", "doc.badge.ellipsis", $model.cert)
          choose("Закрытый ключ PEM", "key", $model.keyPath)
        }
      }
    }.padding(.horizontal, 15).padding(.vertical, 13)
      .background(Color.surface, in: RoundedRectangle(cornerRadius: 15))
  }

  private func choose(_ title: String, _ icon: String, _ path: Binding<String>) -> some View {
    let file = path.wrappedValue
    return Button {
      if let url = pick() { path.wrappedValue = url.path; problem = "" }
    } label: {
      Label(file.isEmpty ? title : URL(fileURLWithPath: file).lastPathComponent,
        systemImage: file.isEmpty ? icon : "checkmark.circle.fill")
        .font(.system(size: 13, weight: .medium)).lineLimit(1).truncationMode(.middle)
        .frame(maxWidth: .infinity, minHeight: 33).foregroundStyle(model.accent)
        .background(model.accent.opacity(0.09), in: RoundedRectangle(cornerRadius: 10))
    }.help(file.isEmpty ? title : file).accessibilityLabel(file.isEmpty ? title : title + " выбран")
  }

  private func start() {
    let trim = { (s: String) in s.trimmingCharacters(in: .whitespacesAndNewlines) }
    if new && trim(space).isEmpty { problem = "Введите название пространства"; return }
    if new && trim(name).isEmpty { problem = "Введите своё имя"; return }
    if new && trim(nick).isEmpty { problem = "Выберите ник"; return }
    guard available else { problem = "Выберите Wi-Fi или Ethernet для участников"; return }
    if !model.pilot {
      guard !trim(model.domain).isEmpty else { problem = "Укажите имя сервера для HTTPS"; return }
      guard !model.cert.isEmpty && !model.keyPath.isEmpty else {
        problem = "Выберите сертификат и закрытый ключ PEM"
        return
      }
      model.domain = trim(model.domain)
    }
    problem = ""
    model.port = trim(model.port)
    Task { await model.launch(trim(name), trim(nick), trim(space)) }
  }
}

extension Model {
  func refreshAdapters(_ choices: [Adapter] = Adapter.all) {
    adapters = choices
    // Keep the interface the host chose. If a saved network has disappeared,
    // do not move an existing space to another network without a selection.
    if choices.contains(where: { $0.id == netID }) { return }
    netID = exists ? "" : choices.first?.id ?? ""
  }
}
