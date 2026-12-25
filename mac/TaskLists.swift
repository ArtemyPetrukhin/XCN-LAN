import SwiftUI

// Keeping the unedited text allows a pasted list to be corrected without losing lines.
struct TaskListDraft: Codable, Equatable {
  var heading = ""
  var body = ""
  var title: String { heading.trimmingCharacters(in: .whitespacesAndNewlines) }
  var lines: [String] {
    body.split(whereSeparator: \.isNewline).map {
      $0.trimmingCharacters(in: .whitespacesAndNewlines)
    }.filter { !$0.isEmpty }
  }
  var warning: String {
    if title.unicodeScalars.count > 120 { return "Сократите заголовок до 120 символов." }
    let tasks = lines
    if tasks.count > 20 { return "В списке больше 20 дел. Уберите лишние строки." }
    if let i = tasks.firstIndex(where: { $0.unicodeScalars.count > 160 }) {
      return "Сократите пункт №\(i + 1) до 160 символов."
    }
    return ""
  }
  var ready: Bool { !title.isEmpty && !lines.isEmpty && warning.isEmpty }
  var message: Obj { ["text": title, "tasks": lines] }
  var preview: Obj {
    [
      "text": title.isEmpty ? "Название списка" : title,
      "tasks": lines.prefix(20).map { ["title": $0, "assignee": "", "done": false] as Obj },
    ]
  }
}

struct TaskListComposer: View {
  private enum Field { case title, tasks }
  @EnvironmentObject var m: Model
  @FocusState private var focus: Field?
  @State private var draft = TaskListDraft()
  @State private var preview = false
  @State private var draftID = ""
  @State private var submitted = false
  @State private var pasteFailure = ""

  var body: some View {
    VStack(alignment: .leading, spacing: 15) {
      HStack(spacing: 9) {
        Image(systemName: "checklist").foregroundStyle(m.accent)
        Text(preview ? "Так список увидят в чате" : "Участники смогут взять дела на себя.")
          .font(.system(size: 13)).foregroundStyle(Color.muted)
        Spacer(minLength: 0)
        Button {
          preview.toggle()
          if !preview { focus = .tasks }
        } label: {
          Label(preview ? "К вводу" : "Просмотр", systemImage: preview ? "pencil" : "eye")
            .font(.system(size: 13, weight: .medium)).foregroundStyle(m.accent)
        }.disabled(!preview && (!draft.warning.isEmpty || draft.lines.isEmpty))
      }
      if preview {
        ScrollView {
          TaskListCard(item: draft.preview, preview: true)
            .padding(14).frame(maxWidth: .infinity)
        }.frame(maxHeight: 310).background(ChatBackdrop(design: m.activeDesign))
          .clipShape(RoundedRectangle(cornerRadius: 15))
      } else {
        VStack(alignment: .leading, spacing: 7) {
          HStack {
            Text("Название").fontWeight(.semibold)
            Spacer()
            counter(draft.title.unicodeScalars.count, 120)
          }
          TextField("Например, подготовка к поездке", text: $draft.heading)
            .textFieldStyle(.plain).focused($focus, equals: .title)
            .onSubmit { focus = .tasks }
            .padding(.horizontal, 12).frame(height: 39)
            .background(Color.surface, in: RoundedRectangle(cornerRadius: 11))
            .overlay(border(.title, draft.title.unicodeScalars.count > 120))
        }
        VStack(alignment: .leading, spacing: 7) {
          HStack {
            Text("Дела").fontWeight(.semibold)
            counter(draft.lines.count, 20)
            Spacer()
            Button(action: paste) {
              Label("Вставить список", systemImage: "doc.on.clipboard")
                .font(.system(size: 13, weight: .medium)).foregroundStyle(m.accent)
            }.help("Добавить строки из буфера обмена в конец списка")
          }
          ZStack(alignment: .topLeading) {
            TextEditor(text: $draft.body)
              .font(.system(size: 14)).lineSpacing(6).scrollContentBackground(.hidden)
              .focused($focus, equals: .tasks).padding(.horizontal, 7).padding(.vertical, 10)
              .accessibilityLabel("Дела, каждое с новой строки")
            if draft.body.isEmpty {
              Text("Забронировать столик\nСобрать пожелания\nЗаказать такси")
                .foregroundStyle(Color.muted).opacity(0.8).lineSpacing(6)
                .padding(.leading, 12).padding(.top, 10).allowsHitTesting(false)
                .accessibilityHidden(true)
            }
          }
          .frame(minHeight: 96, idealHeight: 162, maxHeight: 208)
          .background(Color.surface, in: RoundedRectangle(cornerRadius: 11))
          .overlay(
            border(
              .tasks,
              draft.lines.count > 20 || draft.lines.contains { $0.unicodeScalars.count > 160 }))
          Text("Каждое дело с новой строки, до 160 символов.")
            .font(.system(size: 12)).foregroundStyle(Color.muted)
        }
      }
      if !draft.warning.isEmpty || !pasteFailure.isEmpty {
        Text(draft.warning.isEmpty ? pasteFailure : draft.warning)
          .font(.system(size: 12)).foregroundStyle(Color.danger)
      }
      HStack(spacing: 12) {
        if draft != TaskListDraft() {
          Button {
            if confirm("Очистить список?", "Название и все введённые дела будут удалены.") {
              preview = false
              draft = TaskListDraft()
              focus = .title
            }
          } label: {
            Image(systemName: "trash").frame(width: 34, height: 36).contentShape(Rectangle())
              .foregroundStyle(Color.muted)
          }.help("Очистить черновик списка").accessibilityLabel("Очистить черновик списка")
        }
        Button(action: post) {
          HStack {
            Text("Отправить список")
            Text("⌘↩").font(.system(size: 12, weight: .medium)).opacity(0.78).accessibilityHidden(
              true)
          }.font(.system(size: 14, weight: .semibold))
            .foregroundStyle(draft.ready ? Color.onAccent : .muted)
            .frame(maxWidth: .infinity, minHeight: 40)
            .background(draft.ready ? m.accent : .surface, in: Capsule()).contentShape(Capsule())
        }.keyboardShortcut(.return, modifiers: .command).disabled(!draft.ready || submitted)
      }
    }.font(.system(size: 14)).foregroundStyle(Color.text).buttonStyle(.plain).tint(m.accent)
      .onAppear {
        draftID = m.draftKey + "#tasks"
        if let string = m.drafts[draftID],
          let saved = try? JSONDecoder().decode(TaskListDraft.self, from: Data(string.utf8))
        {
          draft = saved
        }
        focus = draft.title.isEmpty ? .title : .tasks
      }
      .onChange(of: draft) { _, value in
        pasteFailure = ""
        guard !submitted, !draftID.isEmpty, draftID == m.draftKey + "#tasks" else { return }
        if value == TaskListDraft() {
          m.drafts.removeValue(forKey: draftID)
        } else if let bytes = try? JSONEncoder().encode(value) {
          m.drafts[draftID] = String(decoding: bytes, as: UTF8.self)
        }
        m.persist()
      }
  }

  private func border(_ field: Field, _ error: Bool) -> some View {
    RoundedRectangle(cornerRadius: 11).strokeBorder(
      error ? Color.danger : focus == field ? m.accent : .divider,
      lineWidth: focus == field || error ? 1.5 : 1
    )
    .allowsHitTesting(false)
  }

  private func counter(_ current: Int, _ max: Int) -> some View {
    Text("\(current) / \(max)").font(.system(size: 12)).monospacedDigit()
      .foregroundStyle(current > max ? Color.danger : .muted)
  }

  private func paste() {
    guard let pasted = NSPasteboard.general.string(forType: .string),
      !pasted.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    else {
      pasteFailure = "В буфере обмена нет текста."
      return
    }
    if !draft.body.isEmpty && draft.body.last?.isNewline != true { draft.body += "\n" }
    draft.body += pasted
    focus = .tasks
  }

  private func post() {
    guard draft.ready, !submitted, !m.saved, !m.readOnly, draftID == m.draftKey + "#tasks" else {
      return
    }
    submitted = true
    m.drafts.removeValue(forKey: draftID)
    m.modal = ""
    m.send(draft.message)
  }
}

private struct SharedTask {
  let title: String, assignee: String, done: Bool
  init(_ row: Obj) {
    title = row.s("title")
    assignee = row.s("assignee")
    done = row.b("done")
  }
  func canManage(_ viewer: String, _ author: String) -> Bool {
    !viewer.isEmpty && (viewer == assignee || viewer == author)
  }
}

struct TaskListCard: View {
  @EnvironmentObject private var m: Model
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let item: Obj
  var preview = false
  @State private var expanded = false
  @State private var busy = Set<Int>()

  private var frozen: Bool {
    !preview && (m.saved || item.b("frozen") || !item.s("source").isEmpty)
  }
  private var locked: Bool { preview || frozen || m.readOnly }
  private var color: Color { m.activeDesign.color }
  private var tasks: [SharedTask] { item.list("tasks").map(SharedTask.init) }

  var body: some View {
    let all = tasks
    let done = all.filter(\.done).count
    let total = all.count
    let complete = done == total && total > 0
    let visible = expanded || preview ? total : min(5, total)
    return VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 6) {
        Image(systemName: complete ? "checkmark.seal.fill" : "checklist")
        Text(complete ? "Всё готово" : "Кто берёт?")
        if frozen {
          Label("Копия", systemImage: "lock.fill").foregroundStyle(Color.muted)
            .help("Состояние списка на момент сохранения")
        }
        Spacer()
        Text("\(done) из \(total)").monospacedDigit()
      }.font(.system(size: 12, weight: .semibold)).foregroundStyle(color)
      Text(item.s("text")).font(.system(size: m.fontSize, weight: .semibold))
        .fixedSize(horizontal: false, vertical: true).textSelection(.enabled).padding(.vertical, 9)
      GeometryReader { geo in
        Capsule().fill(Color.divider)
          .overlay(alignment: .leading) {
            Capsule().fill(color).frame(
              width: geo.size.width * CGFloat(done) / CGFloat(max(1, total))
            )
            .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: done)
          }
      }.frame(height: 5).padding(.bottom, 5).accessibilityLabel("Выполнено \(done) из \(total)")
      ForEach(0..<visible, id: \.self) { i in
        if i > 0 { Divider().padding(.leading, 31) }
        row(all[i], index: i)
      }
      if total > 5 && !preview {
        Divider()
        Button {
          expanded.toggle()
        } label: {
          HStack(spacing: 6) {
            Text(expanded ? "Свернуть" : "Показать ещё \(total - visible)")
            Image(systemName: expanded ? "chevron.up" : "chevron.down").font(
              .system(size: 10, weight: .bold))
          }.font(.system(size: 13, weight: .medium)).foregroundStyle(color)
            .frame(maxWidth: .infinity).padding(.top, 10).contentShape(Rectangle())
        }
      }
    }
    .font(.system(size: 13)).foregroundStyle(Color.text).buttonStyle(.plain)
    .padding(.horizontal, 14).padding(.top, 13).padding(.bottom, total > 5 && !preview ? 13 : 5)
    .frame(maxWidth: 354, alignment: .leading)
    .background(Color.sidebar, in: RoundedRectangle(cornerRadius: m.radius))
    .overlay(RoundedRectangle(cornerRadius: m.radius).strokeBorder(Color.divider))
  }

  private func row(_ job: SharedTask, index: Int) -> some View {
    let mine = job.assignee == m.me
    let canManage = !locked && job.canManage(m.me, item.s("uid"))
    let label = job.done ? "Вернуть в работу" : "Отметить выполненным"
    let person = m.user(job.assignee)
    let name = mine ? "Вы" : person.s("name").isEmpty ? "Участник" : person.s("name")
    return HStack(spacing: 8) {
      if canManage {
        Button {
          update(index, job.done ? "reopen" : "finish")
        } label: {
          marker(job, interactive: true)
        }.help(label).accessibilityLabel(label + " — " + job.title)
      } else {
        marker(job, interactive: false).accessibilityLabel(job.done ? "Выполнено" : "Не выполнено")
      }
      VStack(alignment: .leading, spacing: 4) {
        Text(job.title).font(m.activeDesign.type(max(13, m.fontSize - 1)))
          .strikethrough(job.done, color: Color.muted)
          .foregroundStyle(job.done ? Color.muted : .text).fixedSize(
            horizontal: false, vertical: true)
        if !job.assignee.isEmpty {
          HStack(spacing: 5) {
            Avatar(uid: job.assignee, size: 16).accessibilityHidden(true)
            Text(name).lineLimit(1).font(.system(size: 11, weight: mine ? .semibold : .regular))
              .foregroundStyle(mine ? color : Color.muted)
          }.help(person.s("nick").isEmpty ? name : name + " · @" + person.s("nick"))
        }
      }
      Spacer(minLength: 0)
      if busy.contains(index) {
        ProgressView().controlSize(.mini).frame(width: 49)
      } else if !job.done && job.assignee.isEmpty && (!locked || preview) {
        Button {
          update(index, "take")
        } label: {
          Text("Беру").font(.system(size: 12, weight: .semibold)).foregroundStyle(color)
            .padding(.horizontal, 12).frame(height: 27)
            .background(color.opacity(0.13), in: Capsule()).contentShape(Capsule())
        }.accessibilityLabel("Беру — " + job.title).allowsHitTesting(!preview)
      } else if !job.done && canManage && !job.assignee.isEmpty {
        Button {
          update(index, "release")
        } label: {
          Text("Снять").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.muted)
            .padding(.horizontal, 9).frame(height: 27)
            .background(Color.surface, in: Capsule()).contentShape(Capsule())
        }.help(mine ? "Снять с себя" : "Освободить задачу")
          .accessibilityLabel("Освободить задачу — " + job.title)
      }
    }.frame(minHeight: 28).padding(.vertical, 8).disabled(busy.contains(index))
  }

  private func marker(_ job: SharedTask, interactive: Bool) -> some View {
    Image(systemName: job.done ? "checkmark.circle.fill" : "circle")
      .font(.system(size: 18, weight: .medium))
      .foregroundStyle(job.done || interactive ? color : Color.muted.opacity(0.55))
      .frame(width: 23, height: 25).contentShape(Rectangle())
  }

  private func update(_ index: Int, _ action: String) {
    guard !locked, !busy.contains(index), tasks.indices.contains(index) else { return }
    let payload: Obj = ["room": item.s("room"), "seq": item.seq, "index": index, "action": action]
    busy.insert(index)
    Task {
      defer { busy.remove(index) }
      do { _ = try await m.api("task", payload) } catch { m.hint(m.describe(error)) }
      m.sync()
    }
  }
}
