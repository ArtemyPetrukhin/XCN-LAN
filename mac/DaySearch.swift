import SwiftUI

struct DaySearchPanel: View {
  @EnvironmentObject var m: Model
  @ObservedObject var picker: DateBrowser
  private var choice: SearchDay { picker.chosen }
  private var today: SearchDay { SearchDay() }
  private func month(_ delta: Int) { picker.select(choice.adding(months: delta), in: m) }
  private func title(_ text: String) -> some View {
    HStack(spacing: 5) {
      Text(text).lineLimit(1)
      Image(systemName: "chevron.down").font(.system(size: 10, weight: .medium)).foregroundStyle(
        Color.muted)
    }.fixedSize().padding(.horizontal, 5).contentShape(Rectangle())
  }
  private var monthBar: some View {
    HStack(spacing: 6) {
      Icon("chevron.left", "Предыдущий месяц  ⇞") { month(-1) }.disabled(
        choice.year == 1971 && choice.month == 1)
      Spacer(minLength: 1)
      Menu {
        Picker(
          "Месяц", selection: Binding(get: { choice.month }, set: { month($0 - choice.month) })
        ) {
          ForEach(1...12, id: \.self) { i in Text(SearchDay.monthNames[i - 1]).tag(i) }
        }.pickerStyle(.inline)
      } label: {
        title(SearchDay.monthNames[choice.month - 1])
      }
      .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
      Menu {
        Picker(
          "Год", selection: Binding(get: { choice.year }, set: { month(($0 - choice.year) * 12) })
        ) {
          ForEach((1971...picker.maxYear).reversed(), id: \.self) { i in Text(String(i)).tag(i) }
        }.pickerStyle(.inline)
      } label: {
        title(String(choice.year))
      }
      .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
      Spacer(minLength: 1)
      Icon("chevron.right", "Следующий месяц  ⇟") { month(1) }.disabled(
        choice.year == picker.maxYear && choice.month == 12)
    }.padding(.horizontal, 5).font(.system(size: 14, weight: .semibold))
      .frame(height: 36).background(Color.surface, in: RoundedRectangle(cornerRadius: 11))
  }
  private var grid: some View {
    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 7), spacing: 3) {
      ForEach(["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"], id: \.self) { day in
        Text(day).font(.system(size: 11, weight: .medium)).foregroundStyle(Color.muted).frame(
          height: 18)
      }
      ForEach(picker.days) { day in
        let hits = picker.hits?[day.id]
        CalendarDayButton(
          day: day, stat: hits, current: day.id == today.id, active: day.id == choice.id,
          other: day.month != choice.month
        ) {
          picker.select(day, in: m)
        }.disabled(day.year < 1971 || day.year > picker.maxYear)
      }
    }
  }
  @ViewBuilder private var result: some View {
    if !picker.error.isEmpty {
      HStack {
        Text(picker.error).lineLimit(2).help(picker.error).foregroundStyle(Color.muted)
        Spacer()
        Button {
          picker.refresh(m)
        } label: {
          Label("Повторить", systemImage: "arrow.clockwise")
        }
        .foregroundStyle(m.accent)
      }.frame(height: 43)
    } else {
      let enabled = (picker.selected?.count ?? 0) > 0
      HStack(spacing: 10) {
        VStack(alignment: .leading, spacing: 2) {
          Text(choice.title).font(.system(size: 14, weight: .semibold))
          Text(
            enabled
              ? picker.selected!.label : picker.selected == nil ? "Проверяем…" : "Совпадений нет"
          )
          .font(.system(size: 12)).foregroundStyle(Color.muted)
        }
        Spacer(minLength: 1)
        if m.canJump && enabled {
          Button("К первому") { picker.apply(m, first: true) }.foregroundStyle(m.accent)
            .help("Перейти к первому совпадению")
        }
        Button {
          picker.apply(m)
        } label: {
          Text("Показать за день").font(.system(size: 13, weight: .semibold))
            .foregroundStyle(enabled ? Color.onAccent : Color.muted)
            .padding(.horizontal, 13).frame(height: 36)
            .background(enabled ? m.accent : Color.surface, in: Capsule())
        }.disabled(!enabled).help("Показать за день  ↩")
      }.lineLimit(1).frame(height: 43)
    }
  }
  var body: some View {
    VStack(spacing: 9) {
      monthBar
      grid
      HStack(spacing: 12) {
        if picker.hits != nil {
          Text("За месяц · \(picker.amount)").foregroundStyle(Color.muted)
        }
        Spacer(minLength: 1)
        if picker.find.day > 0 {
          Button("Снять фильтр по дате") { picker.apply(m, clear: true) }.foregroundStyle(m.accent)
        }
        Button("Сегодня") { picker.select(today, in: m) }.foregroundStyle(m.accent)
      }.frame(height: 22).font(.system(size: 12, weight: .medium))
      Divider()
      result
    }.font(.system(size: 13))
      .onChange(of: m.state.i("cursor")) { _, _ in picker.refresh(m, delay: true) }
  }
}

private struct CalendarDayButton: View {
  @EnvironmentObject var m: Model
  let day: SearchDay, stat: DateBrowser.Hit?
  let current, active, other: Bool
  let select: () -> Void
  @State private var hover = false
  private var count: Int { stat?.count ?? 0 }
  var body: some View {
    let color: Color = active ? .onAccent : current ? m.accent : count > 0 ? .text : .muted
    let background: Color =
      active ? m.accent : hover ? .selected : count > 0 ? m.accent.opacity(0.10) : .clear
    Button(action: select) {
      Text(String(day.number)).font(
        .system(size: 13, weight: active || count > 0 ? .semibold : .regular)
      )
      .foregroundStyle(color).monospacedDigit().padding(.bottom, 4).frame(maxWidth: .infinity)
      .frame(height: 33).background(background, in: RoundedRectangle(cornerRadius: 10))
      .overlay {
        if current && !active { RoundedRectangle(cornerRadius: 10).strokeBorder(m.accent) }
      }
      .overlay(alignment: .bottom) {
        if count > 0 {
          Capsule().fill(active ? Color.onAccent : m.accent)
            .frame(width: count < 5 ? 4 : count < 30 ? 9 : 15, height: 3).padding(.bottom, 4)
        }
      }.opacity(other && count == 0 && !active ? 0.52 : 1).contentShape(Rectangle())
    }.onHover { hover = $0 }.accessibilityLabel(day.title)
      .accessibilityValue(stat?.label ?? "").accessibilityAddTraits(active ? .isSelected : [])
  }
}
