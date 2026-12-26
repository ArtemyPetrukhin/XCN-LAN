import SwiftUI

let gradients = ["default", "graphite", "ocean", "forest", "plum"]
let illustrations = ["sumi", "chrome", "dune", "grove"]
let backgrounds = gradients + illustrations
let backgroundTitles = ["Базовый", "Графит", "Океан", "Лес", "Слива"]
func backdrop(_ id: String) -> LinearGradient {
  let pair: (Color, Color)
  switch id {
  case "graphite": pair = (.themed("24252C", "E0E3EA"), .themed("13141B", "F7F7F9"))
  case "ocean": pair = (.themed("12293F", "D7EBFE"), .themed("0E1724", "F2FAFF"))
  case "forest": pair = (.themed("18332B", "D8EDE4"), .themed("0A1616", "EFF7ED"))
  case "plum": pair = (.themed("35253C", "F4DCF0"), .themed("151422", "F3F0FD"))
  case "sumi": pair = (.themed("316065", "BBD7D2"), .themed("12202D", "F2F7F4"))
  case "chrome": pair = (.themed("434863", "BFC5DF"), .themed("19192C", "EFF2FA"))
  case "dune": pair = (.themed("7F3422", "FFB67D"), .themed("291819", "F1E0D4"))
  case "grove": pair = (.themed("16423D", "BAD9BD"), .themed("0B171F", "E4ECEE"))
  default: pair = (.canvas, .canvas)
  }
  return LinearGradient(
    colors: [pair.0, pair.1], startPoint: .topLeading, endPoint: .bottomTrailing)
}
struct StyleChange {
  let scope: String
  var values: Obj
  let replace: Bool
  var payload: Obj { ["scope": scope, "values": values, "replace": replace] }

  func staging(in queued: [StyleChange]) -> [StyleChange] {
    var next = self
    if !replace, let prior = queued.first(where: { $0.scope == scope }) {
      next = prior
      next.values.merge(values) { _, value in value }
    }
    return queued.filter { $0.scope != scope } + [next]
  }
}

extension Model {
  var baseStyle: Obj { ChatDesign().fields.merging(prefs.obj("chatStyle")) { _, v in v } }
  var chatStyle: Obj {
    let global = baseStyle
    return global.merging(global.obj("rooms").obj(room)) { _, v in v }
  }
  var activeDesign: ChatDesign { ChatDesign(settings: chatStyle).resolved(prefs.s("accent")) }
  var radius: Double { activeDesign.radius }
  func gap(_ grouped: Bool) -> CGFloat { activeDesign.gap(grouped) }

  func updateStyle(_ changes: Obj, in roomID: String? = nil, replace: Bool = false) {
    if let roomID, roomID == room, changes["background"] != nil || (changes.isEmpty && replace) { hidePhoto() }
    var changes = changes
    // Complete static themes omit motionFX on the wire, but must override inherited motion.
    if changes["motionFX"] == nil && ChatDesign().fields.keys.allSatisfy({ changes[$0] != nil }) {
      changes["motionFX"] = MotionFX().fields
    }
    var global = baseStyle
    if let roomID, !roomID.isEmpty {
      var rooms = global.obj("rooms")
      let previous: Obj = replace ? [:] : rooms.obj(roomID)
      let next = previous.merging(changes) { _, v in v }
      if next.isEmpty { rooms.removeValue(forKey: roomID) } else { rooms[roomID] = next }
      global["rooms"] = rooms
    } else {
      global.merge(changes) { _, v in v }
    }
    let change = StyleChange(scope: roomID ?? "", values: changes, replace: replace)
    pref("chatStyle", global, style: change)
  }
  func resetRoomStyle() { updateStyle([:], in: room, replace: true) }
  func style(_ name: String, _ value: Any, forChat: Bool = false) {
    updateStyle([name: value], in: forChat ? room : nil)
  }
}
struct ChoiceStrip: View {
  @EnvironmentObject var m: Model
  let items: [String], selected: Int, choose: (Int) -> Void
  var body: some View {
    HStack(spacing: 3) {
      ForEach(items.indices, id: \.self) { i in
        Button {
          choose(i)
        } label: {
          Text(items[i]).font(.system(size: 13, weight: selected == i ? .semibold : .medium))
            .lineLimit(1).minimumScaleFactor(0.75).frame(maxWidth: .infinity, minHeight: 31)
            .foregroundStyle(i == selected ? Color.text : .muted)
            .background(
              i == selected ? Color.selected : .clear, in: RoundedRectangle(cornerRadius: 9)
            )
            .contentShape(Rectangle())
        }.accessibilityAddTraits(selected == i ? .isSelected : [])
      }
    }.padding(3).background(Color.surface, in: RoundedRectangle(cornerRadius: 12))
  }
}

struct StyleEditor: View {
  @EnvironmentObject var m: Model
  @Environment(\.accessibilityReduceMotion) private var reduced
  var forChat = false
  @State private var tab = 0
  @State private var size: Double?
  @State private var corner: Double?
  @State private var intensity: Double?
  @State private var amount: Double?
  @State private var sending = false
  @State private var picker = false
  @State private var search = ""
  @State private var retry: (room: String, design: ChatDesign, cid: String)?

  private var raw: ChatDesign { ChatDesign(settings: forChat ? m.chatStyle : m.baseStyle) }
  private var preview: ChatDesign {
    var design = raw.resolved(m.prefs.s("accent"))
    if let corner { design.corners = Int(corner) }
    if let intensity { design.intensity = Int(intensity) }
    if let amount { design.motionFX.amount = Int(amount) }
    return design
  }
  private func set(_ changes: Obj) { m.updateStyle(changes, in: forChat ? m.room : nil) }
  private var hasOverride: Bool {
    forChat ? m.shownPhoto != nil || !m.baseStyle.obj("rooms").obj(m.room).isEmpty : raw != ChatDesign()
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      if !forChat {
        ChoiceStrip(
          items: ["Светлая", "Тёмная", "Системная"], selected: m.prefs["theme"] as? Int ?? 1
        ) {
          m.pref("theme", $0)
        }
        HStack {
          Text("Акцент").fontWeight(.medium)
          Spacer()
          Swatches(selected: m.prefs.s("accent").isEmpty ? palette[0] : m.prefs.s("accent")) {
            m.pref("accent", $0)
          }
        }
        slider("Размер текста", value: m.fontSize, staging: $size, range: 13...23) {
          m.pref("size", $0)
        }
      }
      DesignPreview(design: preview, size: size ?? m.fontSize, photo: forChat ? m.shownPhoto : nil)
      ChoiceStrip(items: ["Темы", "Фон", "Движение", "Сообщения", "Текст"], selected: tab) {
        tab = $0
      }
      if forChat {
        ScrollView { settings.padding(.horizontal, 1).padding(.bottom, 2) }
          .scrollBounceBehavior(.basedOnSize).id(tab)
      } else {
        settings
      }
      Divider()
      HStack(spacing: 10) {
        Button {
          if forChat { m.resetRoomStyle() } else { set(ChatDesign().fields) }
        } label: {
          Label(
            forChat ? "Как во всех чатах" : "Сбросить тему", systemImage: "arrow.counterclockwise"
          )
          .foregroundStyle(Color.muted).font(.system(size: 13, weight: .medium))
        }.disabled(!hasOverride)
        Spacer(minLength: 1)
        Button {
          if forChat {
            send(to: m.room)
          } else {
            search = ""
            picker = true
          }
        } label: {
          HStack(spacing: 6) {
            if sending {
              ProgressView().controlSize(.small)
            } else {
              Image(systemName: "paperplane.fill")
            }
            Text(forChat ? "Отправить тему в чат" : "Поделиться темой…")
          }.font(.system(size: 13, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.85)
            .padding(.horizontal, 14).frame(height: 35)
            .foregroundStyle(Color.onAccent).background(m.accent, in: Capsule()).contentShape(
              Capsule())
        }.disabled(sending).popover(isPresented: $picker) { destinationPicker }
      }
    }.font(.system(size: 14)).tint(m.accent)
      .disabled(sending)
      .onAppear { if forChat && m.shownPhoto != nil { tab = 1 } }
  }

  private var settings: some View {
    VStack(alignment: .leading, spacing: 13) {
      switch tab {
      case 0:
        HStack {
          Text(preview.presetName ?? (raw == ChatDesign() ? "Стандартная тема" : "Своя тема"))
            .fontWeight(.semibold)
          Spacer()
          Button {
            set(preview.shuffled().fields)
          } label: {
            Label("Удивить меня", systemImage: "dice").font(.system(size: 13, weight: .semibold))
              .foregroundStyle(m.accent).padding(.horizontal, 11).padding(.vertical, 6)
              .background(m.accent.opacity(0.11), in: Capsule()).contentShape(Capsule())
          }
        }
        if let version = m.themeRevision {
          MyThemes(current: preview, revision: version) { set($0.fields) }
            .id(m.state.s("device"))
        }
        LazyVGrid(
          columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 4), spacing: 11
        ) {
          ForEach(ChatDesign.presets.indices, id: \.self) { i in
            let preset = ChatDesign.presets[i]
            thumbnail(
              preset.name, active: (!forChat || m.shownPhoto == nil) && preset.design == preview, action: { set(preset.design.fields) }
            ) {
              ThemeSwatch(design: preset.design)
            }
          }
        }
      case 1:
        if forChat { ChatPhotoControls() }
        Text("Иллюстрации").fontWeight(.semibold)
        HStack(spacing: 8) {
          ForEach(illustrations, id: \.self) { id in
            let title = ChatDesign.presets.first { $0.design.background == id }?.name ?? id
            thumbnail(title, active: (!forChat || m.shownPhoto == nil) && raw.background == id, action: { set(["background": id]) }) {
              ChatBackdrop(design: ChatDesign(background: id), swatch: true).frame(height: 68)
            }
          }
        }
        Text("Цвет фона").fontWeight(.semibold)
        HStack(spacing: 8) {
          ForEach(gradients.indices, id: \.self) { i in
            let id = gradients[i]
            thumbnail(
              backgroundTitles[i], active: (!forChat || m.shownPhoto == nil) && raw.background == id, action: { set(["background": id]) }
            ) {
              backdrop(id).frame(height: 44)
            }
          }
        }
        Text("Узор").fontWeight(.semibold)
        HStack(spacing: 8) {
          ForEach(ChatDesign.patterns.indices, id: \.self) { i in
            let pattern = ChatDesign.patterns[i]
            thumbnail(
              ["Нет", "Точки", "Сетка", "Волны", "Орбиты"][i], active: raw.pattern == pattern,
              action: { set(["pattern": pattern]) }
            ) {
              ChatBackdrop(
                design: ChatDesign(background: raw.background, pattern: pattern, intensity: 25),
                scale: 0.55
              ).frame(height: 44)
            }
          }
        }
        if raw.pattern != "none" {
          slider(
            "Контраст узора", value: Double(raw.intensity), staging: $intensity, range: 1...25,
            suffix: "%"
          ) {
            set(["intensity": $0])
          }
        }
      case 2: motionSettings
      case 3:
        Text("Мои сообщения").fontWeight(.semibold)
        choices("bubbles", ["neutral", "tint", "solid"], ["Нейтральные", "С оттенком", "Яркие"])
        HStack(spacing: 9) {
          Button {
            set(["ink": ""])
          } label: {
            Label("Акцент", systemImage: raw.ink.isEmpty ? "checkmark.circle.fill" : "circle")
              .foregroundStyle(raw.ink.isEmpty ? m.accent : Color.muted)
              .font(.system(size: 13, weight: .medium))
          }.help("Использовать цвет акцента приложения")
          Spacer(minLength: 1)
          Swatches(selected: raw.ink) { value in
            var changes: Obj = ["ink": value]
            if raw.bubbles == "neutral" { changes["bubbles"] = "tint" }
            set(changes)
          }
        }
        Text("Форма").fontWeight(.semibold)
        choices("shape", ["round", "tail", "outline"], ["Скругление", "Уголок", "Контур"])
        slider("Радиус углов", value: Double(raw.corners), staging: $corner, range: 6...22) {
          set(["corners": $0])
        }
      default:
        Text("Шрифт сообщений").fontWeight(.semibold)
        choices("font", ["system", "round", "mono"], ["Системный", "Округлый", "Моноширинный"])
        Text("Интервал между сообщениями").fontWeight(.semibold)
        choices("density", ["tight", "normal", "wide"], ["Плотный", "Обычный", "Свободный"])
        Toggle("Время сообщений", isOn: Binding(get: { raw.time }, set: { set(["time": $0]) }))
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
  }

  private func changeMotion(_ change: (inout MotionFX) -> Void) {
    var fx = raw.motionFX
    change(&fx)
    set(["motionFX": fx.fields])
  }

  private var motionSettings: some View {
    let fx = raw.motionFX
    return VStack(alignment: .leading, spacing: 13) {
      HStack {
        Text("Движение").fontWeight(.semibold)
        Spacer()
        Button { changeMotion { $0 = MotionFX() } } label: {
          HStack(spacing: 5) {
            if fx.kind == "none" { Image(systemName: "checkmark") }
            Text("Без движения")
          }.font(.system(size: 13, weight: .medium))
            .foregroundStyle(fx.kind == "none" ? m.accent : Color.muted)
            .padding(.horizontal, 12).padding(.vertical, 7)
            .background(fx.kind == "none" ? m.accent.opacity(0.12) : Color.surface, in: Capsule())
            .contentShape(Capsule())
        }.accessibilityAddTraits(fx.kind == "none" ? .isSelected : [])
      }
      LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 3), spacing: 9) {
        ForEach(1..<MotionFX.kinds.count, id: \.self) { i in
          let kind = MotionFX.kinds[i]
          thumbnail(
            MotionFX.labels[i], active: kind == fx.kind,
            action: {
              changeMotion { $0.kind = kind }
            }
          ) {
            MotionSample(kind: kind).frame(height: 46)
          }
        }
      }
      if fx.kind != "none" {
        HStack {
          Text("Скорость").fontWeight(.medium)
          ChoiceStrip(items: ["Медленно", "Обычно", "Быстро"], selected: fx.speed - 1) { index in
            changeMotion { $0.speed = index + 1 }
          }
        }
        slider(
          "Насыщенность", value: Double(fx.amount), staging: $amount, range: 1...10, suffix: " / 10"
        ) { v in
          changeMotion { $0.amount = v }
        }
        Toggle(
          "Отклик на курсор",
          isOn: Binding(
            get: { fx.interact },
            set: { v in
              changeMotion { $0.interact = v }
            })
        ).help("Координаты курсора остаются на этом Mac.")
        if reduced {
          Text("Движение отключено в Универсальном доступе macOS.")
            .font(.system(size: 12)).foregroundStyle(Color.muted)
        } else if m.prefs["motion"] as? Bool == false {
          Button("Включить анимации в профиле") { m.pref("motion", true) }
            .font(.system(size: 13, weight: .medium)).foregroundStyle(m.accent)
        }
      }
    }
  }

  private func choices(_ key: String, _ values: [String], _ labels: [String]) -> some View {
    ChoiceStrip(items: labels, selected: values.firstIndex(of: raw.fields.s(key)) ?? 0) {
      set([key: values[$0]])
    }
  }

  private func slider(
    _ title: String, value: Double, staging: Binding<Double?>, range: ClosedRange<Double>,
    suffix: String = " пт", commit: @escaping (Int) -> Void
  ) -> some View {
    HStack {
      Text(title)
      Slider(
        value: Binding(get: { staging.wrappedValue ?? value }, set: { staging.wrappedValue = $0 }),
        in: range, step: 1
      ) { dragging in
        guard !dragging, let v = staging.wrappedValue else { return }
        commit(Int(v))
        staging.wrappedValue = nil
      }.accessibilityLabel(title)
      Text("\(Int(staging.wrappedValue ?? value))\(suffix)").monospacedDigit().frame(
        width: 46, alignment: .trailing)
    }
  }

  private func thumbnail<Sample: View>(
    _ title: String, active: Bool, action: @escaping () -> Void, @ViewBuilder sample: () -> Sample
  ) -> some View {
    let shape = RoundedRectangle(cornerRadius: 10)
    let miniature = sample()
    return Button(action: action) {
      VStack(spacing: 5) {
        miniature.clipShape(shape)
          .overlay(
            shape.strokeBorder(
              active ? m.accent : Color.text.opacity(0.14), lineWidth: active ? 2 : 1)
          )
          .overlay(alignment: .topTrailing) {
            if active {
              Image(systemName: "checkmark.circle.fill").symbolRenderingMode(.palette)
                .foregroundStyle(Color.onAccent, m.accent).padding(5)
            }
          }
        Text(title).lineLimit(1).font(.system(size: 12, weight: active ? .semibold : .regular))
          .foregroundStyle(active ? Color.text : .muted)
      }.frame(maxWidth: .infinity).contentShape(Rectangle())
    }.accessibilityAddTraits(active ? .isSelected : [])
  }

  private var destinationPicker: some View {
    let rooms = m.rooms.filter {
      $0.s("kind") != "saved"
        && (search.isEmpty || m.title($0).localizedCaseInsensitiveContains(search))
    }
    return VStack(alignment: .leading, spacing: 10) {
      Text("Отправить тему").font(.system(size: 16, weight: .semibold))
      TextField("Поиск чатов", text: $search).textFieldStyle(.roundedBorder)
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 4) {
          if search.isEmpty { ActionLine("bookmark", "В избранное") { send(to: m.me) } }
          ForEach(rooms, id: \.id) { r in
            ActionLine(r.s("kind") == "group" ? "person.2" : "person", m.title(r)) {
              send(to: r.id)
            }
          }
          if !search.isEmpty && rooms.isEmpty {
            Text("Чаты не найдены").foregroundStyle(Color.muted)
          }
        }
      }.frame(height: 210)
    }.buttonStyle(.plain).padding(16).frame(width: 300)
  }

  private func send(to room: String) {
    guard !sending, !room.isEmpty else { return }
    picker = false
    sending = true
    let design = preview
    let cid: String
    if let retry, retry.room == room && retry.design == design {
      cid = retry.cid
    } else {
      cid = UUID().uuidString
    }
    retry = (room, design, cid)
    var message: Obj = ["room": room, "cid": cid, "design": design.fields]
    let destination = m.draftKey
    if forChat { message.merge(m.messageContext()) { _, value in value } }
    Task {
      defer { sending = false }
      do {
        _ = try await m.api("send", message)
        retry = nil
        if forChat && destination == m.draftKey && m.modal == "style" {
          if m.reply.seq == message.i("reply") && m.quoteText == message.s("quoteText") {
            m.reply = [:]
            m.quoteText = ""
          }
          m.modal = ""
        }
        m.sync()
        m.hint(room == m.me ? "Тема добавлена в избранное" : "Тема отправлена")
      } catch { m.hint(m.describe(error)) }
    }
  }
}

struct DesignCard: View {
  @EnvironmentObject var m: Model
  let design: ChatDesign
  @State private var previous: Obj?
  private var current: Obj {
    m.saved ? ChatDesign(settings: m.baseStyle).fields : m.baseStyle.obj("rooms").obj(m.room)
  }
  private var applied: Bool {
    let saved = current
    return design.fields.keys.allSatisfy { saved[$0] != nil }
      && ChatDesign(settings: saved) == design
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack {
        Image(systemName: "paintpalette.fill").foregroundStyle(design.color)
        Text(design.presetName ?? "Оформление чата").font(.system(size: 14, weight: .semibold))
        Spacer(minLength: 4)
        if applied { Image(systemName: "checkmark.circle.fill").foregroundStyle(design.color) }
      }
      DesignPreview(design: design, miniature: true)
      if design.motionFX.kind != "none" {
        Label("Движение · " + design.motionFX.title, systemImage: "sparkles")
          .font(.system(size: 12)).foregroundStyle(Color.muted)
          .help("Увеличьте предпросмотр, чтобы увидеть эффект")
      }
      if applied {
        HStack {
          Text(m.saved ? "Общая тема" : "Применено в этом чате").foregroundStyle(Color.muted)
          Spacer()
          if let previous {
            Button("Отменить") {
              m.updateStyle(previous, in: m.saved ? nil : m.room, replace: true)
              self.previous = nil
            }.foregroundStyle(m.accent)
          }
        }.frame(height: 32)
      } else {
        Button {
          previous = current
          m.updateStyle(design.fields, in: m.saved ? nil : m.room, replace: true)
        } label: {
          Text(m.saved ? "Сделать общей темой" : "Применить для себя в этом чате")
            .fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 34)
            .foregroundStyle(Color.onAccent).background(design.color, in: Capsule()).contentShape(
              Capsule())
        }
      }
    }.font(.system(size: 13)).foregroundStyle(Color.text).padding(12)
      .frame(maxWidth: 320).background(Color.sidebar, in: RoundedRectangle(cornerRadius: 17))
      .overlay(RoundedRectangle(cornerRadius: 17).strokeBorder(Color.divider))
  }
}
