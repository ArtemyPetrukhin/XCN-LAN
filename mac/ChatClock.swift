import Foundation

// Parse the server's UTC timestamps once and compare the local calendar
// components, including year. The two repeated hours on a fall-back day
// have identical clock labels but different instants.
@MainActor final class ChatClock {
  static private(set) var shared = ChatClock()

  final class Stamp {
    let instant: Double
    let key: Int
    let day, time, short, full, compact: String
    init(
      _ instant: Double, _ key: Int, _ day: String, _ time: String, _ short: String, _ full: String,
      _ compact: String
    ) {
      self.instant = instant
      self.key = key
      self.day = day
      self.time = time
      self.short = short
      self.full = full
      self.compact = compact
    }
    func joins(_ previous: Stamp) -> Bool {
      let dt = instant - previous.instant
      return key == previous.key && dt >= 0 && dt < 180
    }
  }

  private let calendar: Calendar
  private let today, yesterday, year: Int
  private let localTime, dayLabel, shortDay, shortYear: DateFormatter
  private let fractional = ISO8601DateFormatter()
  private let seconds = ISO8601DateFormatter()
  private let cache = NSCache<NSString, Stamp>()
  private let unknown = Stamp(.nan, -1, "", "", "", "", "")

  init(now: Date = Date(), zone: TimeZone = .current) {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = zone
    calendar = cal
    today = Self.key(now, cal)
    yesterday = Self.key(cal.date(byAdding: .day, value: -1, to: now) ?? now, cal)
    year = today / 10000
    fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    func make(_ pattern: String) -> DateFormatter {
      let f = DateFormatter()
      f.locale = Locale(identifier: "ru_RU")
      f.calendar = cal
      f.timeZone = zone
      f.dateFormat = pattern
      return f
    }
    localTime = make("HH:mm")
    dayLabel = make("d MMMM")
    shortDay = make("d MMM")
    shortYear = make("dd.MM.yy")
    cache.countLimit = 4096
  }

  private static func key(_ date: Date, _ cal: Calendar) -> Int {
    let fields = cal.dateComponents([.year, .month, .day], from: date)
    let year = (fields.year ?? 0) * 10000
    let month = (fields.month ?? 0) * 100
    return year + month + (fields.day ?? 0)
  }

  static func refresh(force: Bool = false) -> Bool {
    let now = Date()
    let zone = TimeZone.current
    if !force && shared.calendar.timeZone == zone && shared.today == key(now, shared.calendar) {
      return false
    }
    shared = ChatClock(now: now, zone: zone)
    return true
  }

  func stamp(_ item: Obj) -> Stamp {
    let raw = item.s("time")
    guard !raw.isEmpty else { return unknown }
    let id = raw as NSString
    if let cached = cache.object(forKey: id) { return cached }
    guard let date = fractional.date(from: raw) ?? seconds.date(from: raw) else { return unknown }
    let key = Self.key(date, calendar)
    let dateYear = key / 10000
    let time = localTime.string(from: date)
    let long = dayLabel.string(from: date)
    let withYear = long + " " + String(dateYear)
    let short = (dateYear == year ? shortDay : shortYear).string(from: date)
    let label =
      key == today ? "Сегодня" : key == yesterday ? "Вчера" : dateYear == year ? long : withYear
    let hint = key == today ? time : key == yesterday ? "Вчера" : short
    let result = Stamp(
      date.timeIntervalSince1970, key, label, time, hint, withYear + ", " + time,
      short + ", " + time)
    cache.setObject(result, forKey: id)
    return result
  }
}

@MainActor func clockText(_ item: Obj, short: Bool = false) -> String {
  let stamp = ChatClock.shared.stamp(item)
  return short ? stamp.short : stamp.time
}
