import AppKit
import SwiftUI

// Keep the same target for links even when only part of the label is visible.
struct MessageExcerpt {
  let text: AttributedString
  let folded: Bool
  let search: String
  static func needsReading(_ source: String) -> Bool {
    if source.utf16.count > 420 { return true }
    var count = 0
    for character in source where character.isNewline {
      count += 1
      if count > 7 { return true }
    }
    return false
  }

  @MainActor init(item: Obj, model: Model, query: String, solid: Bool = false) {
    let source = item.s("text")
    let rich = model.messageText(item)
    let raw = source as NSString
    let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
    let focus =
      needle.isEmpty
      ? NSRange(location: NSNotFound, length: 0)
      : raw.range(of: needle, options: [.caseInsensitive, .literal])
    var styled = rich
    if focus.location != NSNotFound, let match = Range(focus, in: source),
      let range = Range(match, in: styled)
    {
      styled[range].backgroundColor = solid ? Color.onAccent : model.accent
      styled[range].foregroundColor = solid ? model.accent : Color.onAccent
    }
    guard Self.needsReading(source) else {
      text = styled
      folded = false
      search = ""
      return
    }

    var target = focus
    if target.location == NSNotFound,
      let run = rich.runs.first(where: {
        $0.link?.scheme == "xcn-person" && $0.link?.lastPathComponent == model.me
      }),
      let range = Range(run.range, in: source)
    {
      target = NSRange(range, in: source)
    }
    search = target.location == NSNotFound ? "" : raw.substring(with: target)
    let anchor = target.location == NSNotFound ? 0 : target.location
    let aim = target.location == NSNotFound ? 0 : NSMaxRange(target)
    let budget = max(142, min(280, Int(226 * 15 / model.fontSize)))
    var start = max(0, anchor - budget / 3)
    var lines = 0
    func newLine(_ i: Int) -> Bool {
      let u = raw.character(at: i)
      return u == 10 || u == 8232 || u == 8233
        || (u == 13 && (i + 1 >= raw.length || raw.character(at: i + 1) != 10))
    }
    if start < anchor {
      for i in stride(from: anchor - 1, through: start, by: -1) where newLine(i) {
        lines += 1
        if lines > 2 {
          start = i + 1
          break
        }
      }
    }
    if start > 0 && start < anchor {
      let word = raw.rangeOfCharacter(
        from: .whitespacesAndNewlines, options: [],
        range: NSRange(location: start, length: min(29, anchor - start)))
      if word.location != NSNotFound { start = NSMaxRange(word) }
    }
    var end = min(raw.length, max(start + budget, aim))
    lines = 0
    for i in start..<end where newLine(i) {
      lines += 1
      if lines > 5 && i >= aim {
        end = i
        break
      }
    }
    if end < raw.length && end > start + 28 && raw.character(at: end) != 32 {
      let space = raw.rangeOfCharacter(
        from: .whitespacesAndNewlines, options: .backwards,
        range: NSRange(location: end - 28, length: 28))
      if space.location != NSNotFound && space.location >= aim { end = space.location }
    }
    while start < anchor && (newLine(start) || raw.character(at: start) == 32) { start += 1 }
    while end > max(start + 1, aim) && (newLine(end - 1) || raw.character(at: end - 1) == 32) {
      end -= 1
    }
    let span = raw.rangeOfComposedCharacterSequences(
      for: NSRange(location: start, length: max(1, end - start)))
    if let range = Range(span, in: source), let slice = Range(range, in: styled) {
      var result = AttributedString()
      if span.location > 0 { result.append(AttributedString("… ")) }
      result.append(AttributedString(styled[slice]))
      if NSMaxRange(span) < raw.length { result.append(AttributedString("…")) }
      text = result
      folded = span.length < raw.length
    } else {
      text = AttributedString(String(source.prefix(100)) + "…")
      folded = true
    }
  }
}

struct ReadInFull: View {
  @EnvironmentObject var m: Model
  let item: Obj
  var query = ""
  var solid = false
  var body: some View {
    Button {
      DocumentSession.openMessage(item, model: m, search: query)
    } label: {
      HStack(spacing: 3) {
        Text("Читать целиком")
        Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold))
      }.font(.system(size: 13, weight: .semibold))
        .foregroundStyle(solid ? Color.onAccent : m.accent)
        .padding(.vertical, 3)
        .contentShape(Rectangle())
    }.buttonStyle(.plain).accessibilityLabel("Читать целиком")
  }
}
