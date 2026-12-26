import SwiftUI

struct SearchDay: Equatable, Identifiable {
  let id: Int
  let date: Date
  let calendar: Calendar
  var year: Int { id / 10_000 }
  var month: Int { id / 100 % 100 }
  var number: Int { id % 100 }
  var midnight: Int { Int(calendar.startOfDay(for: date).timeIntervalSince1970) }
  var range: [Int] { [midnight, adding(1).midnight] }
  var compact: String { String(format: "%02d.%02d.%02d", number, month, year % 100) }
  private static let formattedMonths: [String] = {
    let f = DateFormatter()
    f.calendar = Calendar(identifier: .gregorian)
    f.locale = Locale(identifier: "ru_RU")
    return f.monthSymbols
  }()
  var title: String { String(number) + " " + Self.formattedMonths[month - 1] + " " + String(year) }
  static let monthNames: [String] = {
    let f = DateFormatter()
    f.locale = Locale(identifier: "ru_RU")
    return f.standaloneMonthSymbols.map { $0.capitalized }
  }()
  init(_ date: Date = Date(), zone: TimeZone = .current) {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = zone
    let parts = cal.dateComponents([.day, .month, .year], from: date)
    calendar = cal
    let year = (parts.year ?? 0) * 10000
    let month = (parts.month ?? 0) * 100
    id = year + month + (parts.day ?? 0)
    self.date = cal.date(bySettingHour: 12, minute: 0, second: 0, of: date) ?? date
  }
  init(key: Int, zone: TimeZone = .current) {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = zone
    let parts = DateComponents(year: key / 10000, month: key / 100 % 100, day: key % 100, hour: 12)
    self.init(cal.date(from: parts) ?? Date(), zone: zone)
  }
  func adding(_ days: Int = 0, months: Int = 0) -> SearchDay {
    let delta = DateComponents(month: months, day: days)
    return SearchDay(calendar.date(byAdding: delta, to: date) ?? date, zone: calendar.timeZone)
  }
  var weekStart: SearchDay {
    let first = adding(1 - number)
    return first.adding(-((calendar.component(.weekday, from: first.date) + 5) % 7))
  }
}

@MainActor final class DateBrowser: ObservableObject, Identifiable {
  struct Hit {
    let count, first: Int
    var label: String {
      let suffix: String
      switch count % 100 {
      case 11...14: suffix = "сообщений"
      default:
        switch count % 10 {
        case 1: suffix = "сообщение"
        case 2...4: suffix = "сообщения"
        default: suffix = "сообщений"
        }
      }
      return "\(count) \(suffix)"
    }
  }
  let id = UUID()
  let find: ConversationSearch
  let scope: ConversationSearch.Scope
  let session: UUID
  let generation: UUID
  let maxYear: Int
  @Published private(set) var chosen: SearchDay
  @Published private(set) var days = [SearchDay]()
  @Published private(set) var hits: [Int: Hit]?
  @Published private(set) var error = ""
  private var loading: Task<Void, Never>?
  private var revision = UUID()
  private var pending = false
  private var span = [Int]()
  init(_ m: Model, _ find: ConversationSearch, initial: Int) {
    self.find = find
    scope = find.scope(m, savedFilter: find.savedFilter)
    let day =
      initial > 0 ? SearchDay(key: initial) : find.day > 0 ? SearchDay(key: find.day) : SearchDay()
    chosen = day
    maxYear = max(day.year, SearchDay().year + 1)
    generation = m.book.generation
    session = m.discussion.session
  }
  var amount: Int {
    days.reduce(0) { n, day in n + (day.month == chosen.month ? hits?[day.id]?.count ?? 0 : 0) }
  }
  var selected: Hit? { hits?[chosen.id] }
  func summary(_ m: Model) -> String {
    var result = [String]()
    if !scope.term.isEmpty { result.append("«" + String(scope.term.prefix(44)) + "»") }
    if !scope.author.isEmpty {
      result.append(scope.author == m.me ? "Мои сообщения" : m.user(scope.author).s("name"))
    }
    if !scope.filter.isEmpty, let label = messageFilters.first(where: { $0.0 == scope.filter })?.1 {
      result.append(label)
    }
    if !scope.collection.isEmpty { result.append(scope.collection) }
    if scope.thread > 0 { result.append("Ветка") }
    return result.joined(separator: " · ")
  }
  func current(_ m: Model) -> Bool {
    m.modal == "calendar" && m.dateBrowser === self && m.canBrowseDates
      && m.conversationSearch === find
      && m.room == scope.room && m.discussion.session == session && m.book.generation == generation
      && !m.current.isEmpty
  }
  func cancel() {
    revision = UUID()
    loading?.cancel()
    loading = nil
    pending = false
  }
  func select(_ value: SearchDay, in m: Model) {
    guard current(m), (1971...maxYear).contains(value.year) else { return }
    let first = value.weekStart
    chosen = value
    if days.first?.id == first.id, days.contains(where: { $0.month == value.month }), !span.isEmpty
    {
      return
    }
    cancel()
    let dates = (0...42).map { first.adding($0) }
    days = Array(dates.prefix(42))
    span = dates.map(\.midnight)
    hits = nil
    refresh(m)
  }
  func refresh(_ m: Model, delay: Bool = false) {
    guard current(m) else { return }
    guard loading == nil else {
      pending = true
      return
    }
    let request = UUID()
    revision = request
    var params = scope.params(before: 0)
    params.removeValue(forKey: "before")
    params["dateRange"] = span
    error = ""
    loading = Task { [weak self, weak m] in
      guard let self, let m else { return }
      defer {
        if revision == request {
          loading = nil
          if pending {
            pending = false
            refresh(m, delay: true)
          }
        }
      }
      do {
        if delay { try await Task.sleep(for: .milliseconds(200)) }
        guard revision == request, current(m) else { return }
        let result = try await m.api("calendar", params)
        guard revision == request, current(m), !Task.isCancelled else { return }
        let rows = result.list("days")
        guard rows.count == days.count else { throw URLError(.cannotParseResponse) }
        var next = [Int: Hit]()
        for (day, row) in zip(days, rows) {
          let count = row.i("count")
          let first = row.i("first")
          guard row["count"] != nil, row["first"] != nil, count >= 0, first >= 0,
            (count == 0) == (first == 0)
          else { throw URLError(.cannotParseResponse) }
          next[day.id] = Hit(count: count, first: first)
        }
        hits = next
      } catch {
        if !Task.isCancelled, revision == request, current(m) {
          hits = nil
          self.error = m.describe(error)
        }
      }
    }
  }
  func apply(_ m: Model, first: Bool = false, clear: Bool = false) {
    guard current(m), clear || (selected?.count ?? 0) > 0 else { return }
    let target = selected?.first ?? 0
    m.modal = ""
    m.stopJump()
    m.searchThread = true
    find.day = clear ? 0 : chosen.id
    find.begin(find.scope(m, savedFilter: find.savedFilter), in: m)
    if first && !clear && target > 0 && m.canJump {
      m.openMessage(target, source: .search, phrase: scope.term)
    }
  }
  func handle(_ key: UInt16, in m: Model) -> Bool {
    guard current(m) else { return false }
    switch key {
    case 123: select(chosen.adding(-1), in: m)
    case 124: select(chosen.adding(1), in: m)
    case 125: select(chosen.adding(7), in: m)
    case 126: select(chosen.adding(-7), in: m)
    case 116: select(chosen.adding(months: -1), in: m)
    case 121: select(chosen.adding(months: 1), in: m)
    case 36, 76: apply(m)
    default: return false
    }
    return true
  }
}
extension Model {
  var canBrowseDates: Bool { state.i("searchAPI") > 0 && state.i("calendarAPI") > 0 }
  func showCalendar(_ initial: Int = 0) {
    guard canBrowseDates, modal.isEmpty, let find = conversationSearch else { return }
    notice = ""
    menuSeq = 0
    let picker = DateBrowser(self, find, initial: initial)
    dateBrowser = picker
    modal = "calendar"
    picker.select(picker.chosen, in: self)
  }
}
