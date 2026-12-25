import SwiftUI

/// Only the local host receives these requests. The server never sends it the answer.
struct ReturnAccess: View {
  @EnvironmentObject var m: Model
  let ticket: Obj
  @State private var answer = ""
  @State private var expanded = false
  var identity: String { ticket.s("name") + "  @" + ticket.s("nick") }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 16) {
        Label("Возврат доступа", systemImage: "person.badge.key.fill")
          .font(.headline).foregroundStyle(m.accent)
        Text(identity).lineLimit(1).truncationMode(.middle)
        Spacer()
        Button(expanded ? "Свернуть" : "Проверить") { expanded.toggle() }
          .foregroundStyle(m.accent)
        Button("Отказать") { m.action("deny", ["id": ticket.id]) }.foregroundStyle(Color.danger)
      }
      if expanded {
        Text("Убедитесь, что перед вами владелец профиля. Введите шесть знаков с его нового устройства. Оно получит доступ к личным чатам и избранному. Все старые сеансы и код восстановления перестанут действовать.")
          .foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true)
        HStack {
          TextField("Код с экрана участника", text: $answer)
            .field().frame(width: 240)
          Button("Вернуть доступ") {
            guard confirm("Вернуть доступ к профилю " + identity + "?",
              "Подтверждайте только после личной проверки. Участник получит всю историю переписки.") else { return }
            m.action("approve", ["id": ticket.id, "code": answer.trimmingCharacters(in: .whitespaces)])
            answer = ""
          }.disabled(answer.trimmingCharacters(in: .whitespaces).count != 6)
            .foregroundStyle(m.accent)
        }
      }
    }.padding(15).background(Color.surface)
  }
}
