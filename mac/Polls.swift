import SwiftUI

private struct PollAnswer: Identifiable, Equatable {
  let id = UUID()
  var text = ""
  var value: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
}

private enum PollDuration: Int, CaseIterable {
  case manual = 0
  case quarter = 15
  case hour = 60
  case day = 1440
  case week = 10080
  case custom = -1
  var title: String {
    switch self {
    case .manual: "Вручную"
    case .quarter: "Через 15 минут"
    case .hour: "Через час"
    case .day: "Через сутки"
    case .week: "Через неделю"
    case .custom: "Указать дату…"
    }
  }
}

struct PollComposer: View {
  @EnvironmentObject var m: Model
  @State private var question = ""
  @State private var answers = [PollAnswer(), PollAnswer()]
  @State private var anonymous = false
  @State private var multiple = false
  @State private var canChange = true
  @State private var duration = PollDuration.manual
  @State private var deadline = Date().addingTimeInterval(3600)
  @State private var cid = UUID().uuidString
  @State private var sending = false
  @State private var failure = ""
  @State private var formHeight: CGFloat = 480
  @State private var questionID = UUID()
  @FocusState private var focus: UUID?

  private var title: String { question.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var options: [String] { answers.map(\.value).filter { !$0.isEmpty } }
  private var duplicates: Bool { Set(options.map { $0.lowercased() }).count != options.count }
  private var warning: String {
    if title.unicodeScalars.count > 500 { return "Сократите вопрос до 500 символов." }
    if let i = answers.firstIndex(where: { $0.value.unicodeScalars.count > 200 }) {
      return "Сократите вариант №\(i + 1) до 200 символов."
    }
    if duplicates { return "Варианты ответов должны отличаться." }
    if duration == .custom && deadline <= Date() { return "Укажите время в будущем." }
    return ""
  }
  private var ready: Bool {
    !sending && !title.isEmpty && options.count >= 2 && warning.isEmpty
  }

  var body: some View {
    VStack(spacing: 12) {
      ScrollViewReader { proxy in
        ScrollView {
          VStack(alignment: .leading, spacing: 16) {
            questionField.id(questionID)
            answerFields
            settings
          }
          .padding(1)
          .background {
            GeometryReader { geometry in
              Color.clear.onChange(of: geometry.size.height, initial: true) { _, height in
                formHeight = ceil(height)
              }
            }
          }
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(maxHeight: min(formHeight, 555))
        .onChange(of: focus) { _, id in
          if let id { withAnimation(.easeOut(duration: 0.15)) { proxy.scrollTo(id) } }
        }
        .onAppear { focus = questionID }
        .disabled(sending)
      }
      if !warning.isEmpty || !failure.isEmpty {
        Text(warning.isEmpty ? failure : warning)
          .font(.system(size: 12)).foregroundStyle(Color.danger).fixedSize(
            horizontal: false, vertical: true)
      }
      Button(action: submit) {
        HStack(spacing: 8) {
          if sending { ProgressView().controlSize(.small) }
          Text(sending ? "Отправляем…" : "Отправить опрос")
          if !sending {
            Text("⌘↩").font(.system(size: 12, weight: .medium)).opacity(0.8).accessibilityHidden(
              true)
          }
        }
        .font(.system(size: 14, weight: .semibold)).foregroundStyle(ready ? Color.onAccent : .muted)
        .frame(maxWidth: .infinity, minHeight: 40)
        .background(ready ? m.accent : .surface, in: Capsule()).contentShape(Capsule())
      }
      .keyboardShortcut(.return, modifiers: .command).disabled(!ready)
      .help("Заполните вопрос и минимум два варианта. Отправить — ⌘↩")
    }
    .font(.system(size: 14)).foregroundStyle(Color.text).buttonStyle(.plain).tint(m.accent)
    .onChange(of: question) { failure = "" }
    .onChange(of: answers) { failure = "" }
    .onChange(of: duration) { failure = "" }
    .onChange(of: deadline) { failure = "" }
  }

  private var questionField: some View {
    VStack(alignment: .leading, spacing: 7) {
      HStack {
        Text("Вопрос").fontWeight(.semibold)
        Spacer()
        Text("\(title.unicodeScalars.count) / 500").monospacedDigit().font(.system(size: 11))
          .foregroundStyle(title.unicodeScalars.count > 500 ? Color.danger : .muted)
      }
      TextField("О чём хотите спросить?", text: $question, axis: .vertical)
        .textFieldStyle(.plain).lineLimit(1...4).focused($focus, equals: questionID)
        .onKeyPress(keys: [.return]) { advance(after: nil, key: $0) }
        .padding(.horizontal, 12).padding(.vertical, 11)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 11))
        .overlay(outline(questionID, invalid: title.unicodeScalars.count > 500))
    }
  }

  private func outline(_ id: UUID, invalid: Bool) -> some View {
    RoundedRectangle(cornerRadius: 11)
      .strokeBorder(
        invalid ? Color.danger : focus == id ? m.accent : .divider,
        lineWidth: invalid || focus == id ? 1.5 : 1)
  }

  private var answerFields: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text("Варианты ответов").fontWeight(.semibold)
        Spacer()
        Text("\(options.count) из 12").monospacedDigit().font(.system(size: 11)).foregroundStyle(
          Color.muted)
      }
      ForEach(answers) { answer in
        let index = answers.firstIndex { $0.id == answer.id } ?? 0
        let invalid =
          answer.value.unicodeScalars.count > 200
          || (!answer.value.isEmpty
            && options.filter { $0.lowercased() == answer.value.lowercased() }.count > 1)
        HStack(spacing: 9) {
          Image(systemName: "line.3.horizontal").font(.system(size: 11, weight: .medium))
            .foregroundStyle(Color.muted).frame(width: 18, height: 28).contentShape(Rectangle())
            .draggable(answer.id.uuidString).help("Перетащите, чтобы изменить порядок")
          TextField("Вариант \(index + 1)", text: answerText(answer.id), axis: .vertical)
            .textFieldStyle(.plain).lineLimit(1...3).focused($focus, equals: answer.id)
            .onKeyPress(keys: [.return]) { advance(after: answer.id, key: $0) }
          if answers.count > 2 {
            Button {
              if focus == answer.id { focus = answers[index == 0 ? 1 : index - 1].id }
              answers.removeAll { $0.id == answer.id }
            } label: {
              Image(systemName: "xmark.circle.fill").foregroundStyle(Color.muted)
                .frame(width: 24, height: 28).contentShape(Rectangle())
            }.help("Удалить вариант").accessibilityLabel("Удалить вариант \(index + 1)")
          }
        }
        .padding(.horizontal, 9).padding(.vertical, 4)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 11))
        .overlay(outline(answer.id, invalid: invalid))
        .dropDestination(for: String.self) { ids, _ in
          guard let from = answers.firstIndex(where: { $0.id.uuidString == ids.first }),
            from != index
          else { return false }
          answers.move(
            fromOffsets: IndexSet(integer: from), toOffset: index + (from < index ? 1 : 0))
          return true
        }
        .id(answer.id)
      }
      if answers.count < 12 {
        Button {
          appendAnswer()
        } label: {
          Label("Добавить вариант", systemImage: "plus.circle.fill")
            .font(.system(size: 13, weight: .medium)).foregroundStyle(m.accent)
            .padding(.vertical, 4).padding(.horizontal, 7)
        }.help("Добавить вариант — ↩ в последнем ответе")
      }
    }
  }

  private func appendAnswer() {
    guard answers.count < 12 else { return }
    let answer = PollAnswer()
    answers.append(answer)
    focus = answer.id
  }

  private func answerText(_ id: UUID) -> Binding<String> {
    Binding {
      answers.first(where: { $0.id == id })?.text ?? ""
    } set: { value in
      if let i = answers.firstIndex(where: { $0.id == id }) { answers[i].text = value }
    }
  }

  private func advance(after id: UUID?, key: KeyPress) -> KeyPress.Result {
    if key.modifiers.contains(.command) {
      submit()
      return .handled
    }
    if key.modifiers.contains(.shift) { return .ignored }
    guard let id, let i = answers.firstIndex(where: { $0.id == id }) else {
      focus = answers.first?.id
      return .handled
    }
    if i + 1 < answers.count {
      focus = answers[i + 1].id
    } else if !answers[i].value.isEmpty {
      appendAnswer()
    }
    return .handled
  }

  private var settings: some View {
    VStack(spacing: 0) {
      setting(
        "Анонимное голосование", "eye.slash", $anonymous,
        note: anonymous
          ? "Видно только количество голосов." : "Всем участникам видны имена и ответы.")
      Divider().padding(.leading, 29)
      setting("Несколько вариантов", "checklist", $multiple)
      Divider().padding(.leading, 29)
      setting("Можно изменить голос", "arrow.triangle.2.circlepath", $canChange)
      Divider().padding(.leading, 29)
      HStack(spacing: 10) {
        Image(systemName: "clock").foregroundStyle(Color.muted).frame(width: 19)
        Text("Завершение")
        Spacer()
        Menu {
          Picker("Завершение", selection: $duration) {
            ForEach(PollDuration.allCases, id: \.self) { choice in
              Text(choice.title).tag(choice)
            }
          }.pickerStyle(.inline)
        } label: {
          HStack(spacing: 5) {
            Text(duration.title)
            Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold))
          }.font(.system(size: 13, weight: .medium)).foregroundStyle(m.accent)
        }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
      }.frame(minHeight: 38)
      if duration == .custom {
        DatePicker(
          "Дата и время", selection: $deadline, displayedComponents: [.date, .hourAndMinute]
        )
        .datePickerStyle(.compact).environment(\.locale, Locale(identifier: "ru_RU"))
        .padding(.leading, 29).padding(.bottom, 11)
      }
    }
    .padding(.horizontal, 12)
    .background(Color.surface, in: RoundedRectangle(cornerRadius: 13))
  }

  private func setting(_ label: String, _ icon: String, _ value: Binding<Bool>, note: String? = nil)
    -> some View
  {
    Toggle(isOn: value) {
      HStack(spacing: 10) {
        Image(systemName: icon).foregroundStyle(Color.muted).frame(width: 19)
        VStack(alignment: .leading, spacing: 3) {
          Text(label)
          if let note {
            Text(note).font(.system(size: 12)).foregroundStyle(Color.muted).fixedSize(
              horizontal: false, vertical: true)
          }
        }
        Spacer(minLength: 0)
      }
    }
    .toggleStyle(.switch).controlSize(.small).frame(minHeight: note == nil ? 38 : 54)
  }

  private func submit() {
    guard ready else { return }
    let room = m.room
    let reply = m.reply.seq
    var data: Obj = [
      "room": room, "cid": cid, "text": title, "options": options,
      "anonymous": anonymous, "multiple": multiple, "canChange": canChange,
    ]
    let destination = m.draftKey
    data.merge(m.messageContext()) { _,v in v }
    if duration != .manual {
      let end =
        duration == .custom ? deadline : Date().addingTimeInterval(Double(duration.rawValue * 60))
      data["expiresAt"] = end.ISO8601Format()
    }
    sending = true
    failure = ""
    Task {
      defer { sending = false }
      do {
        _ = try await m.api("send", data)
        if m.draftKey == destination && m.modal == "poll" {
          if m.reply.seq == reply { m.reply = [:]; m.quoteText = "" }
          m.modal = ""
        }
        m.sync()
      } catch { failure = m.describe(error) }
    }
  }
}

private struct PollSnapshot {
  let options: [String], counts: [Int], total: Int, mine: Set<Int>
  let anonymous: Bool, multiple: Bool, canChange: Bool, frozen: Bool
  let deadline: Date?
  private let voters: [Any]

  init(_ item: Obj) {
    options = item["options"] as? [String] ?? []
    counts = item["counts"] as? [Int] ?? []
    total = item.i("totalVoters")
    mine = Set(item["myVotes"] as? [Int] ?? [])
    anonymous = item.b("anonymous")
    multiple = item.b("multiple")
    canChange = item.b("canChange")
    frozen = item.b("frozen") || !item.s("source").isEmpty
    voters = anonymous ? [] : item["voters"] as? [Any] ?? []
    let end = item.s("expiresAt")
    if end.isEmpty {
      deadline = nil
    } else {
      deadline =
        (try? Date(end, strategy: .iso8601))
        ?? (try? Date(end, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
    }
  }

  func people(_ i: Int) -> [String] {
    guard voters.indices.contains(i) else { return [] }
    return voters[i] as? [String] ?? []
  }

  func count(_ i: Int) -> Int { counts.indices.contains(i) ? counts[i] : 0 }

  // Multiple choices count toward separate options. The denominator is unique voters.
  func fraction(_ i: Int) -> Double { total == 0 ? 0 : Double(count(i)) / Double(total) }
  func percent(_ i: Int) -> Int { Int((100 * fraction(i)).rounded()) }

  var status: String {
    if total == 0 { return "Пока нет голосов" }
    return "Проголосовали · \(total)"
  }
}

struct PollCard: View {
  @EnvironmentObject var m: Model
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let item: Obj
  private let poll: PollSnapshot
  @State private var pending: Set<Int>?
  @State private var hovered: Int?
  @State private var busy = false
  @State private var expired = false
  @State private var showingResults = false

  init(item: Obj) {
    self.item = item
    self.poll = PollSnapshot(item)
  }

  private var closed: Bool { poll.frozen || item.b("closed") || expired }
  private var canVote: Bool { !m.readOnly && !closed && (poll.mine.isEmpty || poll.canChange) }
  private var canStop: Bool {
    !m.readOnly && !closed
      && (m.me == item.s("uid")
        || (m.current.s("kind") == "group" && m.current.s("role") == "admin"))
  }
  private var canRetract: Bool { canVote && !poll.mine.isEmpty }
  private var selected: Set<Int> { pending ?? poll.mine }
  private var needsSubmit: Bool { poll.multiple || !poll.canChange }

  var body: some View {
    VStack(alignment: .leading, spacing: 9) {
      header
      Text(item.s("text")).font(.system(size: m.fontSize, weight: .semibold))
        .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
      if !closed {
        HStack(spacing: 5) {
          Text(poll.multiple ? "Несколько ответов" : "Один ответ")
          if !poll.canChange { Text("·  Голос нельзя изменить") }
        }.font(.system(size: 12)).foregroundStyle(Color.muted)
      }
      VStack(spacing: 6) {
        ForEach(poll.options.indices, id: \.self) { i in
          if canVote {
            Button {
              choose(i)
            } label: {
              row(i)
            }
            .disabled(busy).accessibilityAddTraits(selected.contains(i) ? .isSelected : [])
            .accessibilityHint(needsSubmit ? "Выберите ответ и подтвердите голос" : "Проголосовать")
            .onHover { active in
              if active { hovered = i } else if hovered == i { hovered = nil }
            }
          } else {
            row(i)
          }
        }
      }
      if canVote && needsSubmit { submitButton }
      footer
    }
    .font(.system(size: 13)).foregroundStyle(Color.text).buttonStyle(.plain).tint(m.accent)
    .padding(13).frame(maxWidth: 350, alignment: .leading)
    .background(Color.sidebar, in: RoundedRectangle(cornerRadius: m.radius))
    .overlay(RoundedRectangle(cornerRadius: m.radius).strokeBorder(Color.divider))
    .onChange(of: poll.mine) { pending = nil }
    .task(id: poll.deadline) {
      guard let end = poll.deadline, !item.b("closed") && !poll.frozen else { return }
      while end.timeIntervalSinceNow > 0 {
        do {
          try await Task.sleep(for: .seconds(min(86400, max(0, end.timeIntervalSinceNow))))
        } catch { return }
      }
      expired = true
    }
  }

  private var header: some View {
    HStack(spacing: 6) {
      Image(systemName: poll.anonymous ? "eye.slash" : "chart.bar.fill")
      Text(poll.anonymous ? "Анонимный опрос" : "Открытый опрос")
      Spacer(minLength: 2)
      if poll.frozen {
        Label("Копия", systemImage: "doc.on.doc").help("Результаты на момент сохранения")
      } else if closed {
        Label("Завершён", systemImage: "lock.fill")
      } else {
        if busy { ProgressView().controlSize(.mini) }
        if canStop || canRetract {
          Menu {
            if canRetract {
              Button("Отозвать голос", systemImage: "arrow.uturn.backward") { vote([]) }
            }
            if canStop {
              Button("Завершить опрос…", systemImage: "stop.circle", role: .destructive) {
                if confirm(
                  "Завершить опрос?", "Участники больше не смогут голосовать или менять свой выбор."
                ) {
                  request("stopPoll")
                }
              }
            }
          } label: {
            Image(systemName: "ellipsis").font(.system(size: 15, weight: .bold))
              .frame(width: 26, height: 20).contentShape(Rectangle())
          }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().disabled(busy)
            .help("Действия с опросом").accessibilityLabel("Действия с опросом")
        }
      }
    }
    .font(.system(size: 12, weight: .medium)).foregroundStyle(closed ? Color.muted : m.accent)
    .frame(minHeight: 20)
  }

  private func row(_ i: Int) -> some View {
    let chosen = selected.contains(i)
    let tint = chosen ? m.accent : Color.muted
    let shape = RoundedRectangle(cornerRadius: min(10, m.radius))
    let background = hovered == i && canVote ? Color.selected : Color.surface
    return HStack(spacing: 9) {
      if canVote || chosen {
        let mark = poll.multiple ? "square" : "circle"
        Image(systemName: chosen ? "checkmark." + mark + ".fill" : mark)
          .font(.system(size: 16)).foregroundStyle(tint).frame(width: 18)
      }
      VStack(alignment: .leading, spacing: 6) {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
          Text(poll.options[i]).font(
            .system(size: max(13, m.fontSize - 1), weight: chosen ? .medium : .regular)
          )
          .fixedSize(horizontal: false, vertical: true).multilineTextAlignment(.leading)
          Spacer(minLength: 0)
          if poll.total > 0 {
            Text("\(poll.percent(i))%").font(.system(size: 12, weight: .semibold)).monospacedDigit()
              .foregroundStyle(tint).fixedSize()
          }
        }
        if poll.total > 0 {
          GeometryReader { geo in
            Capsule().fill(Color.divider).overlay(alignment: .leading) {
              Capsule().fill(chosen ? m.accent : m.accent.opacity(0.55))
                .frame(width: geo.size.width * poll.fraction(i))
                .animation(reduceMotion ? nil : .easeOut(duration: 0.22), value: poll.fraction(i))
            }
          }.frame(height: 4)
        }
      }
    }
    .padding(.horizontal, 10).padding(.vertical, 10)
    .background(chosen ? m.accent.opacity(0.12) : background, in: shape)
    .overlay(shape.strokeBorder(chosen ? m.accent.opacity(0.45) : .clear))
    .contentShape(shape).accessibilityElement(children: .ignore)
    .accessibilityLabel(poll.options[i])
    .accessibilityValue("\(chosen ? "Выбрано, " : "")\(poll.count(i)) из \(poll.total)")
    .help("Голосов за этот вариант — \(poll.count(i))")
  }

  private var submitButton: some View {
    let ready = !busy && selected != poll.mine
    let title =
      selected.isEmpty && !poll.mine.isEmpty
      ? "Отозвать голос" : poll.mine.isEmpty ? "Проголосовать" : "Изменить голос"
    return Button {
      vote(selected)
    } label: {
      Text(title).font(.system(size: 13, weight: .semibold))
        .foregroundStyle(ready ? Color.onAccent : .muted)
        .frame(maxWidth: .infinity, minHeight: 33)
        .background(ready ? m.accent : Color.surface, in: Capsule()).contentShape(Capsule())
    }.disabled(!ready)
  }

  private var footer: some View {
    VStack(alignment: .leading, spacing: 7) {
      if !closed, let end = poll.deadline {
        let date = end.formatted(
          .dateTime.day().month().hour().minute().locale(Locale(identifier: "ru_RU")))
        Label("До \(date)", systemImage: "clock")
      }
      HStack(spacing: 6) {
        Text(poll.status).monospacedDigit()
        Spacer(minLength: 2)
        if poll.total > 0 {
          Button {
            showingResults = true
          } label: {
            HStack(spacing: 4) {
              Text("Результаты")
              Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold))
            }.fontWeight(.medium).foregroundStyle(m.accent).contentShape(Rectangle())
          }
          .popover(isPresented: $showingResults) {
            PollResults(poll: poll).environmentObject(m)
          }
        }
      }
    }.font(.system(size: 12)).foregroundStyle(Color.muted)
  }

  private func choose(_ i: Int) {
    if poll.multiple {
      var next = selected
      if !next.insert(i).inserted { next.remove(i) }
      pending = next
    } else if needsSubmit {
      pending = [i]
    } else if !poll.mine.contains(i) {
      vote([i])
    } else {
      vote([])
    }
  }

  private func vote(_ indices: Set<Int>) {
    guard canVote, indices != poll.mine else { return }
    request("vote", ["indices": indices.sorted()])
  }

  private func request(_ op: String, _ extra: Obj = [:]) {
    guard !busy else { return }
    var payload = extra
    payload["room"] = item.s("room").isEmpty ? m.room : item.s("room")
    payload["seq"] = item.seq
    busy = true
    Task {
      defer { busy = false }
      do {
        _ = try await m.api(op, payload)
        pending = nil
      } catch { m.hint(m.describe(error)) }
      m.sync()
    }
  }
}

private struct PollResults: View {
  @EnvironmentObject var m: Model
  @Environment(\.dismiss) private var dismiss
  let poll: PollSnapshot

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack {
        VStack(alignment: .leading, spacing: 3) {
          Text("Результаты").font(.system(size: 16, weight: .semibold))
          Text(poll.status + (poll.anonymous ? "  ·  Анонимно" : ""))
            .font(.system(size: 12)).foregroundStyle(Color.muted)
        }
        Spacer()
        Icon("xmark", "Закрыть") { dismiss() }.foregroundStyle(Color.muted)
      }
      Divider()
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 14) {
          ForEach(poll.options.indices, id: \.self) { i in
            VStack(alignment: .leading, spacing: 8) {
              HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(poll.options[i]).fontWeight(.semibold).fixedSize(
                  horizontal: false, vertical: true)
                Spacer(minLength: 0)
                Text("\(poll.count(i))  ·  \(poll.percent(i))%").monospacedDigit()
                  .foregroundStyle(m.accent).fixedSize()
              }
              if !poll.anonymous {
                ForEach(poll.people(i), id: \.self) { uid in
                  let user = m.user(uid)
                  HStack(spacing: 9) {
                    Avatar(uid: uid, size: 26).accessibilityHidden(true)
                    Text(uid == m.me ? "Вы" : user.s("name").isEmpty ? "Участник" : user.s("name"))
                      .lineLimit(2)
                    if !user.s("nick").isEmpty {
                      Text("@" + user.s("nick")).foregroundStyle(Color.muted).lineLimit(1)
                    }
                  }
                }
              }
            }
          }
        }
      }.scrollBounceBehavior(.basedOnSize)
        .frame(
          height: min(
            360,
            CGFloat(poll.options.count * 40 + (poll.anonymous ? 0 : poll.counts.reduce(0, +) * 34)))
        )
    }
    .padding(16).frame(width: 334).font(.system(size: 13)).foregroundStyle(Color.text).buttonStyle(
      .plain)
  }
}
