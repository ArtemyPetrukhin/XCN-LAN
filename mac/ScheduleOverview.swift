import SwiftUI

extension Model {
  var scheduledRooms: [Obj] {
    guard state.i("scheduleAPI") > 0 else { return [] }
    return rooms.filter { $0.s("kind") != "saved" && $0.obj("scheduled").i("count") > 0 }
      .sorted { a, b in
        let first = a.obj("scheduled")
        let second = b.obj("scheduled")
        let attention = first.i("paused") > 0
        if attention != (second.i("paused") > 0) { return attention }
        let t1 = first.i("next") == 0 ? Int.max : first.i("next")
        let t2 = second.i("next") == 0 ? Int.max : second.i("next")
        if t1 != t2 { return t1 < t2 }
        return title(a).localizedStandardCompare(title(b)) == .orderedAscending
      }
  }
  func showAgenda() {
    guard !scheduledRooms.isEmpty else { return }
    notice = ""
    menuSeq = 0
    modal = "agenda"
  }
  func manageScheduled(_ destination: String) {
    guard modal == "agenda", scheduledRooms.contains(where: { $0.id == destination }) else {
      return
    }
    scheduling = ScheduleSession(self, list: true, overviewRoom: destination)
    modal = "scheduled"
  }
}
struct AgendaButton: View {
  @EnvironmentObject var m: Model
  var body: some View {
    let rows = m.scheduledRooms
    if !rows.isEmpty {
      let total = rows.reduce(0) { $0 + $1.obj("scheduled").i("count") }
      let paused = rows.reduce(0) { $0 + $1.obj("scheduled").i("paused") }
      let note = "Расписание отправок · \(total)" + (paused == 0 ? "" : " · на паузе \(paused)")
      Icon("calendar.badge.clock", note) { m.showAgenda() }
        .foregroundStyle(m.accent)
        .overlay(alignment: .topTrailing) {
          Text(String(total)).font(.system(size: 10, weight: .bold, design: .rounded))
            .foregroundStyle(paused > 0 ? Color.white : Color.onAccent)
            .padding(.horizontal, 4).frame(minWidth: 16, minHeight: 16)
            .background(paused > 0 ? Color.danger : m.accent, in: Capsule())
            .overlay(Capsule().stroke(Color.sidebar, lineWidth: 1.5))
            .offset(x: 5, y: -4).allowsHitTesting(false)
        }
    }
  }
}
struct ScheduleOverview: View {
  @EnvironmentObject var m: Model
  var body: some View {
    let rooms = m.scheduledRooms
    if rooms.isEmpty {
      Text("В очереди пока пусто. Выберите «Отправить позже» в меню +.")
        .font(.system(size: 14)).foregroundStyle(Color.muted)
    } else {
      VStack(alignment: .leading, spacing: 13) {
        Text(
          "Выберите чат, чтобы изменить время или текст. Сообщения в чате останутся непрочитанными."
        )
        .font(.system(size: 13)).foregroundStyle(Color.muted).fixedSize(
          horizontal: false, vertical: true)
        ScrollView {
          LazyVStack(spacing: 0) {
            ForEach(rooms, id: \.id) { chat in
              AgendaLink(chat: chat)
              if chat.id != rooms.last?.id { Divider().padding(.leading, 58) }
            }
          }.padding(.horizontal, 13)
        }.scrollBounceBehavior(.basedOnSize)
          .frame(height: CGFloat(min(rooms.count, 5)) * 75)
          .background(Color.surface, in: RoundedRectangle(cornerRadius: 16))
      }
    }
  }
}

private struct AgendaLink: View {
  @EnvironmentObject var m: Model
  let chat: Obj
  @State private var hover = false
  var body: some View {
    let stats = chat.obj("scheduled")
    let next = stats.i("next")
    let paused = stats.i("paused")
    Button {
      m.manageScheduled(chat.id)
    } label: {
      HStack(spacing: 12) {
        GroupAvatar(room: chat, size: 42)
        VStack(alignment: .leading, spacing: 4) {
          HStack(spacing: 5) {
            if chat.b("archive") {
              Image(systemName: "archivebox").foregroundStyle(Color.muted).accessibilityLabel(
                "Архив")
            }
            Text(m.title(chat)).font(.system(size: 15, weight: .semibold)).lineLimit(1)
          }.foregroundStyle(hover ? m.accent : Color.text)
          if paused > 0 {
            Label("На паузе · \(paused)", systemImage: "pause.circle").foregroundStyle(Color.danger)
          }
          if next > 0 {
            Label(
              SendTime.label(Date(timeIntervalSince1970: TimeInterval(next)), at: m.scheduleNow),
              systemImage: "clock"
            ).foregroundStyle(Color.muted)
          }
        }.font(.system(size: 12))
        Spacer(minLength: 4)
        Text(String(stats.i("count"))).font(.system(size: 12, weight: .semibold, design: .rounded))
          .monospacedDigit()
          .foregroundStyle(m.accent).padding(.horizontal, 7).frame(minWidth: 23, minHeight: 23)
          .background(m.accent.opacity(0.12), in: Capsule())
        Image(systemName: "chevron.right").font(.system(size: 12)).foregroundStyle(Color.muted)
      }.frame(minHeight: 74).contentShape(Rectangle())
    }.onHover { hover = $0 }
  }
}
