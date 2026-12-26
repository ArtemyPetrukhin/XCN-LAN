import SwiftUI

struct ScheduleClock: View {
  @EnvironmentObject var m: Model
  var body: some View {
    let meta = m.current.obj("scheduled")
    let paused = meta.i("paused")
    let color = paused > 0 ? Color.danger : m.accent
    let label = "Запланированные · \(meta.i("count"))" + (paused > 0 ? " · на паузе \(paused)" : "")
    Icon("calendar.badge.clock", label) { m.showScheduled(list: true) }
      .foregroundStyle(color)
      .overlay(alignment: .topTrailing) {
        Circle().fill(color).frame(width: 7, height: 7)
          .overlay(Circle().stroke(Color.surface, lineWidth: 1.5)).allowsHitTesting(false)
      }
  }
}

struct SchedulePanel: View {
  @EnvironmentObject var m: Model
  @ObservedObject var session: ScheduleSession
  private var listKey: String {
    (m.connected ? "online" : "offline") + "-" + m.chat(session.room).obj("scheduled").s("version")
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 13) {
      HStack(spacing: 10) {
        if session.selected != nil {
          Icon("chevron.left", "Назад к запланированным") { session.open(nil, at: m.scheduleNow) }
            .disabled(session.locked).foregroundStyle(m.accent)
        } else if session.overview {
          Icon("chevron.left", "К расписанию отправок") { m.modal = "agenda" }
            .disabled(session.locked).foregroundStyle(m.accent)
        } else {
          Image(systemName: "calendar.badge.clock").font(.system(size: 17, weight: .medium))
            .foregroundStyle(m.accent)
            .frame(width: 36, height: 36).background(
              m.accent.opacity(0.12), in: RoundedRectangle(cornerRadius: 11))
        }
        VStack(alignment: .leading, spacing: 2) {
          Text(m.title(m.chat(session.room))).font(.system(size: 14, weight: .semibold)).lineLimit(
            1)
          Text(
            session.selected != nil
              ? "Изменить отправку"
              : session.creating
                ? (session.parent > 0 ? "Комментарий в ветке" : "Выберите местное время")
                : "До отправки список виден только вам"
          )
          .font(.system(size: 12)).foregroundStyle(Color.muted).lineLimit(1)
        }
        Spacer(minLength: 2)
        if session.busy { ProgressView().controlSize(.small) }
      }
      if !m.connected {
        Text("Нет соединения. Дождитесь подключения к серверу.").foregroundStyle(Color.muted)
      }
      if !session.listError.isEmpty {
        Button {
          Task { await session.refresh(m) }
        } label: {
          Label(session.listError + " Повторить", systemImage: "arrow.clockwise")
        }.foregroundStyle(m.accent)
      }
      ScrollView {
        VStack(alignment: .leading, spacing: 10) {
          if session.editing {
            ScheduleEditor(session: session)
          } else {
            queue
          }
        }.padding(.horizontal, 2)
          .background(
            GeometryReader { proxy in
              Color.clear.onChange(of: proxy.size.height, initial: true) { _, h in height = ceil(h)
              }
            })
      }
      .frame(
        height: min(
          max(height, 54),
          (session.issue.isEmpty ? (session.stale ? 371 : 330) : 276) - (m.connected ? 0 : 34)
            - (session.listError.isEmpty ? 0 : 48))
      )
      .scrollBounceBehavior(.basedOnSize)
      .id(session.selected?.id ?? "new")
      if !session.issue.isEmpty {
        Text(session.issue).foregroundStyle(Color.danger).fixedSize(
          horizontal: false, vertical: true)
      }
      if session.retry != nil {
        Big("Повторить", icon: "arrow.clockwise") { Task { await session.repeatRequest(m) } }
          .disabled(!m.connected || session.busy)
      } else if session.editing && !session.stale {
        TimelineView(.periodic(from: .now, by: 5)) { _ in
          let ok = session.canSave(m)
          let action = session.creating ? "Запланировать" : "Сохранить"
          let warning = session.warning(m.scheduleNow)
          if ok {
            Big(action + " · " + SendTime.label(session.when, at: m.scheduleNow)) {
              Task { await session.save(m) }
            }
          } else {
            let title =
              session.busy
              ? "Сохраняем…"
              : session.count == 0 ? "Напишите сообщение" : warning.isEmpty ? action : warning
            Text(title).font(.system(size: 14, weight: .medium)).multilineTextAlignment(.center)
              .padding(.horizontal, 14).frame(maxWidth: .infinity, minHeight: 44)
              .foregroundStyle(warning.isEmpty ? Color.muted : Color.danger)
              .background(Color.surface, in: Capsule()).accessibilityHint("Отправка недоступна")
          }
        }
      }
    }.font(.system(size: 13))
      .onChange(of: listKey, initial: true) { _, _ in session.queueRefresh(m) }
  }
  @State private var height: CGFloat = 320
  @ViewBuilder private var queue: some View {
    if !session.status.isEmpty {
      Label(session.status, systemImage: "checkmark.circle").foregroundStyle(m.accent)
        .frame(maxWidth: .infinity, alignment: .leading).padding(10)
        .background(m.accent.opacity(0.09), in: RoundedRectangle(cornerRadius: 11))
    }
    if let items = session.items {
      if items.isEmpty {
        VStack(spacing: 9) {
          Image(systemName: "tray").font(.system(size: 27, weight: .light)).foregroundStyle(
            Color.muted)
          Text("В очереди пока пусто").font(.system(size: 15, weight: .semibold))
          Text("Выберите «Отправить позже» в меню + или нажмите ⌥⌘↩.").foregroundStyle(Color.muted)
        }.frame(maxWidth: .infinity, minHeight: 124)
      }
      ForEach(items) { row in ScheduledCard(session: session, row: row) }
    } else if session.listError.isEmpty && m.connected {
      ProgressView().controlSize(.small).frame(maxWidth: .infinity, minHeight: 60)
    }
  }
}

private struct ScheduleEditor: View {
  @EnvironmentObject var m: Model
  @ObservedObject var session: ScheduleSession
  var body: some View {
    VStack(alignment: .leading, spacing: 11) {
      if !session.quote.isEmpty {
        Label(session.quote, systemImage: "arrowshape.turn.up.left").foregroundStyle(Color.muted)
          .lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
      }
      TextEditor(text: $session.text).font(.system(size: 15))
        .scrollContentBackground(.hidden).frame(height: 70)
        .accessibilityLabel("Текст запланированного сообщения").padding(8)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).strokeBorder(Color.divider))
      if !session.stale {
        if let item = session.selected, item.reply > 0 || item.thread > 0 {
          Toggle("Отдельно в основной чат, без цитаты", isOn: $session.detach).toggleStyle(
            .checkbox)
        }
        TimelineView(.periodic(from: .now, by: 10)) { _ in
          HStack(spacing: 7) {
            quick("15 мин", 15)
            quick("1 час", 60)
            quick("Завтра, 09:00", 0)
          }
        }
        HStack(spacing: 8) {
          Label("Отправить", systemImage: "calendar").foregroundStyle(Color.muted)
          Spacer()
          DatePicker(
            "Дата и время отправки", selection: $session.when,
            displayedComponents: [.date, .hourAndMinute]
          )
          .labelsHidden().datePickerStyle(.compact).environment(
            \.locale, Locale(identifier: "ru_RU")
          )
          .tint(m.accent)
        }.padding(.horizontal, 12).frame(minHeight: 43).background(
          Color.surface, in: RoundedRectangle(cornerRadius: 12))
        HStack {
          Label("Без звука", systemImage: session.silent ? "bell.slash" : "bell")
          Spacer()
          Toggle("Без звука", isOn: $session.silent).labelsHidden().toggleStyle(.switch).tint(
            m.accent)
        }.padding(.horizontal, 5)
        if let item = session.selected, item.paused && !session.detach {
          Text(item.pauseNote).foregroundStyle(Color.muted)
        } else {
          Text("Если Mac организатора выключен, сообщение уйдёт после запуска.").font(
            .system(size: 12)
          )
          .foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true)
        }
      } else {
        VStack(alignment: .leading, spacing: 7) {
          if let newer = session.newest {
            Text("Сообщение изменено на другом устройстве. Ваша правка сохранена в этом окне.")
              .foregroundStyle(Color.muted)
            Label(
              newer.paused ? "На паузе" : SendTime.label(newer.when, at: m.scheduleNow),
              systemImage: newer.silent ? "bell.slash" : "clock"
            ).font(.system(size: 12)).foregroundStyle(m.accent)
            Text(newer.text).lineLimit(4).textSelection(.enabled)
            Divider()
            HStack {
              Button("Загрузить новую версию") { session.open(newer, at: m.scheduleNow) }
              Spacer()
              Button("Перенести мой текст") {
                let keep = session.text
                session.open(newer, at: m.scheduleNow)
                session.text = keep
              }
            }.foregroundStyle(m.accent).frame(minHeight: 28)
          } else {
            Text("Этого сообщения больше нет в очереди.").foregroundStyle(Color.muted)
          }
        }.padding(12).frame(maxWidth: .infinity, alignment: .leading).background(
          Color.surface, in: RoundedRectangle(cornerRadius: 11))
      }
    }.disabled(session.locked)
  }
  private func quick(_ title: String, _ minutes: Int) -> some View {
    let active = Calendar.autoupdatingCurrent.isDate(
      session.when, equalTo: SendTime.preset(minutes, after: m.scheduleNow), toGranularity: .minute)
    return Button {
      session.when = SendTime.preset(minutes, after: m.scheduleNow)
    } label: {
      Text(title).font(.system(size: 13, weight: .semibold)).lineLimit(1)
        .frame(maxWidth: .infinity, minHeight: 36)
        .foregroundStyle(active ? m.accent : Color.muted)
        .background(
          active ? m.accent.opacity(0.12) : Color.surface, in: RoundedRectangle(cornerRadius: 11)
        )
        .contentShape(Rectangle())
    }.accessibilityAddTraits(active ? .isSelected : [])
  }
}

private struct ScheduledCard: View {
  @EnvironmentObject var m: Model
  @ObservedObject var session: ScheduleSession
  let row: ScheduledText
  var body: some View {
    VStack(alignment: .leading, spacing: 9) {
      HStack {
        Label(
          row.paused ? "На паузе" : SendTime.label(row.when, at: m.scheduleNow),
          systemImage: row.paused ? "pause.circle" : row.silent ? "bell.slash" : "clock"
        )
        .font(.system(size: 13, weight: .semibold)).foregroundStyle(m.accent)
        Spacer()
        if row.thread > 0 {
          Label("Ветка", systemImage: "bubble.left").font(.system(size: 12)).foregroundStyle(
            Color.muted)
        }
      }
      if row.paused { Text(row.pauseNote).foregroundStyle(Color.muted) }
      if !row.quote.isEmpty {
        Label(row.quote, systemImage: "arrowshape.turn.up.left").lineLimit(2).foregroundStyle(
          Color.muted)
      }
      Text(row.text).lineLimit(5).textSelection(.enabled).font(.system(size: 15))
        .fixedSize(horizontal: false, vertical: true)
      Divider()
      HStack(spacing: 14) {
        if let review = session.review, review.row.id == row.id {
          Text(review.cancel ? "Отменить отправку?" : "Отправить сейчас?").fontWeight(.semibold)
          Spacer()
          Button("Назад") { session.review = nil }.foregroundStyle(Color.muted)
          Button(review.cancel ? "Да, отменить" : "Да, отправить") {
            Task { await session.accept(m) }
          }
          .foregroundStyle(review.cancel ? Color.danger : m.accent).disabled(!m.connected)
        } else {
          Button {
            session.open(row, at: m.scheduleNow)
          } label: {
            Label("Изменить", systemImage: "pencil")
          }.foregroundStyle(m.accent)
          Spacer()
          if row.reason != "source" {
            Icon("paperplane", "Отправить сейчас") {
              session.review = ScheduleSession.Review(row: row, cancel: false)
            }.foregroundStyle(m.accent)
          }
          Icon("trash", "Отменить отправку") {
            session.review = ScheduleSession.Review(row: row, cancel: true)
          }.foregroundStyle(Color.danger)
        }
      }.frame(minHeight: 32).disabled(session.locked)
    }.padding(.horizontal, 14).padding(.top, 14).padding(.bottom, 7)
      .background(Color.surface, in: RoundedRectangle(cornerRadius: 15))
      .overlay(RoundedRectangle(cornerRadius: 15).strokeBorder(Color.divider))
  }
}
