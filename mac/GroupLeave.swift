import SwiftUI

extension Model {
  func canLeaveGroup(_ group: Obj) -> Bool {
    state.i("leaveAPI") > 0 && group.s("kind") == "group" && group.id != "general"
      && group.list("people").count > 1 && group["rosterVersion"] != nil
  }
  func leaveGroup(_ group: Obj, successor: String = "") async throws {
    guard canLeaveGroup(group), !chat(group.id).isEmpty else {
      throw Problem("Проверьте состав группы")
    }
    var request: Obj = ["room": group.id, "rosterVersion": group.i("rosterVersion")]
    if !successor.isEmpty { request["successor"] = successor }
    defer { sync() }
    _ = try await api("leaveGroup", request)
  }
}

struct GroupLeave: View {
  @EnvironmentObject var m: Model
  @State private var original: Obj
  @State private var query = ""
  @State private var chosen = ""
  @State private var warning = ""
  @State private var busy = false
  init(initial: Obj) { _original = State(initialValue: initial) }
  private var current: Obj { m.chat(original.id) }
  private var others: [Obj] { current.list("people").filter { $0.s("uid") != m.me } }
  private var transfer: Bool { !others.isEmpty && !others.contains { $0.s("role") == "admin" } }
  private var stale: Bool { current.i("rosterVersion") != original.i("rosterVersion") }
  private var canSubmit: Bool {
    !busy && !stale && m.canLeaveGroup(current)
      && (!transfer || others.contains { $0.s("uid") == chosen })
  }
  private func submit() {
    guard canSubmit else { return }
    let source = original
    let successor = transfer ? chosen : ""
    busy = true
    warning = ""
    Task {
      do {
        try await m.leaveGroup(source, successor: successor)
        // The membership sync dismisses this dialog. A delayed response
        // must never dismiss another sheet opened while offline.
      } catch {
        busy = false
        warning = m.describe(error)
      }
    }
  }
  private func refresh() {
    original = current
    query = ""
    chosen = ""
    warning = ""
    busy = false
  }
  var body: some View {
    if current.id == m.room && !current.isEmpty && m.state.i("leaveAPI") > 0 {
      VStack(alignment: .leading, spacing: 12) {
        HStack(spacing: 12) {
          GroupAvatar(room: current, size: 44)
          VStack(alignment: .leading, spacing: 3) {
            Text(m.title(current)).font(.system(size: 16, weight: .semibold)).lineLimit(2)
            Text(
              others.isEmpty
                ? "В группе остались только вы"
                : transfer ? "Выберите нового администратора" : "Подтвердите выход"
            )
            .font(.system(size: 13)).foregroundStyle(Color.muted)
          }
          Spacer(minLength: 0)
        }
        Text(
          others.isEmpty
            ? "Можно добавить участника или перенести группу в архив."
            : "Чат исчезнет на всех ваших устройствах. История останется у участников. Вернуть вас сможет администратор."
        )
        .font(.system(size: 14)).fixedSize(horizontal: false, vertical: true)
        if stale && !others.isEmpty {
          Text("Состав группы изменился. Проверьте список участников.")
            .foregroundStyle(Color.danger).font(.system(size: 13)).fixedSize(
              horizontal: false, vertical: true)
        } else if transfer {
          candidates
        }
        if !warning.isEmpty && !stale {
          Text(warning).font(.system(size: 13)).foregroundStyle(Color.danger).fixedSize(
            horizontal: false, vertical: true)
        }
        HStack(spacing: 12) {
          Button(others.isEmpty ? "К группе" : "Отмена") { m.modal = "info" }.foregroundStyle(
            m.accent
          ).frame(minWidth: 95, minHeight: 44).disabled(busy)
          if !others.isEmpty {
            if stale {
              Big("Обновить список") { refresh() }
            } else {
              Button(role: .destructive, action: submit) {
                Text(busy ? "Выходим…" : transfer ? "Передать права и выйти" : "Выйти")
                  .font(.system(size: 15, weight: .semibold)).frame(
                    maxWidth: .infinity, minHeight: 44
                  )
                  .foregroundStyle(canSubmit ? Color.canvas : Color.text).background(
                    canSubmit ? Color.danger : Color.selected, in: Capsule()
                  )
                  .contentShape(Capsule())
              }.disabled(!canSubmit)
            }
          }
        }
      }.onChange(of: current.i("rosterVersion")) { _, _ in busy = false }
    } else {
      Text("Состав группы недоступен").foregroundStyle(Color.muted)
      Big("Закрыть") { m.modal = "" }
    }
  }
  @ViewBuilder private var candidates: some View {
    let ids = Set(others.map { $0.s("uid") })
    let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
    let list = m.users.filter { u in
      ids.contains(u.id)
        && (term.isEmpty
          || (u.s("name") + " @" + u.s("nick")).localizedCaseInsensitiveContains(term))
    }
    if ids.count > 5 {
      TextField("Имя или @ник", text: $query).field().disabled(busy)
        .onChange(of: query) { _, _ in
          chosen = ""
          warning = ""
        }
    }
    ScrollView {
      LazyVStack(spacing: 0) {
        if list.isEmpty { Text("Никого не нашли").foregroundStyle(Color.muted).padding() }
        ForEach(list, id: \.id) { u in
          Button {
            chosen = u.id
            warning = ""
          } label: {
            HStack {
              PersonRow(user: u, showStatus: false)
              Image(systemName: chosen == u.id ? "checkmark.circle.fill" : "circle")
                .font(.system(size: 20)).foregroundStyle(chosen == u.id ? m.accent : Color.muted)
            }.padding(.horizontal, 10).contentShape(Rectangle())
          }.disabled(busy).accessibilityAddTraits(chosen == u.id ? .isSelected : [])
        }
      }
    }.frame(height: min(154, CGFloat(max(1, list.count)) * 50)).background(
      Color.surface, in: RoundedRectangle(cornerRadius: 14))
  }
}
