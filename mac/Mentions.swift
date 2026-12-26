import SwiftUI

private let mentionPattern = try? NSRegularExpression(
  pattern: #"(?<![\p{L}\p{N}_@])@([\p{L}0-9_.-]*)"#)

// Use the server's resolved IDs. An arbitrary @string, a URL or an email never opens an unrelated chat.
extension Model {
  func messageText(_ item: Obj) -> AttributedString {
    let text = item.s("text")
    var value = links(text)
    guard let ids = item["mentions"] as? [String], !ids.isEmpty, let mentionPattern else {
      return value
    }
    var known: [String: String] = [:]
    for id in ids {
      let nick = user(id).s("nick").lowercased()
      if !nick.isEmpty { known[nick] = id }
    }
    for match in mentionPattern.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
      guard var token = Range(match.range, in: text) else { continue }
      var nick = text[token].dropFirst().lowercased()
      if known[nick] == nil {
        while nick.last == "." {
          nick.removeLast()
          token = token.lowerBound..<text.index(before: token.upperBound)
        }
      }
      guard let uid = known[nick], let range = Range(token, in: value),
        value[range].runs.allSatisfy({ $0.link == nil })
      else { continue }
      value[range].link = URL(string: "xcn-person:/\(uid)")
      value[range].inlinePresentationIntent = .stronglyEmphasized
      value[range].underlineStyle = .single
    }
    return value
  }

  func openMention(_ url: URL, item: Obj) -> OpenURLAction.Result {
    if localMessageAddress(url) {
      followMessageAddress(url)
      return .handled
    }
    guard url.scheme == "xcn-person" else { return .systemAction }
    let uid = url.lastPathComponent
    guard let ids = item["mentions"] as? [String], ids.contains(uid), !user(uid).isEmpty else {
      return .discarded
    }
    if uid == me {
      navigate(3)
      panel = "0"
    } else {
      startChat([uid])
    }
    return .handled
  }
}

// The app already intercepts Return and Escape before NSTextView. Reuse that monitor
// while a suggestion is active, keeping native selection, undo and marked text intact.
@MainActor final class MentionKeys: ObservableObject {
  static let shared = MentionKeys()
  @Published private(set) var matches: [Obj] = []
  @Published var selected = 0
  private weak var editor: NSTextView?
  private weak var model: Model?
  private var token = NSRange()
  private var source = ""
  private var room = ""

  func close() {
    if !matches.isEmpty { matches = [] }
    source = ""
    room = ""
    editor = nil
    model = nil
  }

  func update(_ m: Model, text: String) {
    guard m.writing, !m.saved, m.modal.isEmpty, m.menuSeq == 0,
      let input = NSApp.keyWindow?.firstResponder as? NSTextView,
      input.string == text, !input.hasMarkedText(), input.selectedRange().length == 0,
      let mentionPattern, text.contains("@")
    else {
      close()
      return
    }
    let caret = input.selectedRange().location
    guard caret != NSNotFound, caret > 0, caret <= text.utf16.count else {
      close()
      return
    }
    let string = text as NSString
    guard
      let match = mentionPattern.matches(
        in: text, range: NSRange(location: 0, length: string.length)
      )
      .first(where: { $0.range.location < caret && caret <= NSMaxRange($0.range) })
    else {
      close()
      return
    }
    let start = match.range(at: 1).location
    let query = string.substring(with: NSRange(location: start, length: caret - start)).lowercased()
    let members = Set(m.current.list("people").map { $0.s("uid") })
    let people = m.users.filter { u in
      u.id != m.me && members.contains(u.id) && !u.s("nick").isEmpty
        && (query.isEmpty || u.s("nick").localizedCaseInsensitiveContains(query)
          || u.s("name").localizedCaseInsensitiveContains(query))
    }.sorted { a, b in
      let prefixA = a.s("nick").lowercased().hasPrefix(query)
      let prefixB = b.s("nick").lowercased().hasPrefix(query)
      return prefixA != prefixB
        ? prefixA : a.s("name").localizedStandardCompare(b.s("name")) == .orderedAscending
    }
    guard !people.isEmpty else {
      close()
      return
    }
    source = text
    token = match.range
    editor = input
    model = m
    room = m.room
    selected = 0
    matches = people
  }

  func insert(_ index: Int) {
    guard matches.indices.contains(index), let input = editor, let m = model, room == m.room,
      input.string == source,
      m.current.list("people").contains(where: { $0.s("uid") == matches[index].id })
    else {
      close()
      return
    }
    var range = token
    let ns = source as NSString
    if NSMaxRange(range) < ns.length, ns.character(at: NSMaxRange(range)) == 32 {
      range.length += 1
    }
    let name = "@" + matches[index].s("nick") + " "
    close()
    input.window?.makeFirstResponder(input)
    input.insertText(name, replacementRange: range)
  }

  func consume(_ event: NSEvent) -> Bool {
    guard !matches.isEmpty, let m = model, m.writing, room == m.room, m.modal.isEmpty,
      m.menuSeq == 0,
      let input = editor, input === event.window?.firstResponder, !input.hasMarkedText(),
      event.modifierFlags.intersection([.command, .option, .shift, .control]).isEmpty
    else { return false }
    switch event.keyCode {
    case 125: selected = (selected + 1) % matches.count
    case 126: selected = (selected + matches.count - 1) % matches.count
    case 36, 76, 48: insert(selected)
    case 53: close()
    default: return false
    }
    return true
  }
}

struct MentionInput: ViewModifier {
  @EnvironmentObject private var m: Model
  @ObservedObject private var keys = MentionKeys.shared
  var text: String
  var focused: Bool

  func body(content: Content) -> some View {
    content
      .onChange(of: text) { _, value in
        guard focused else { return }
        DispatchQueue.main.async { keys.update(m, text: value) }
      }
      .onReceive(
        NotificationCenter.default.publisher(for: NSTextView.didChangeSelectionNotification)
      ) { note in
        guard focused, let input = note.object as? NSTextView,
          input === NSApp.keyWindow?.firstResponder, input.string == text
        else { return }
        keys.update(m, text: text)
      }
      .onChange(of: focused) { _, yes in if !yes { keys.close() } }
      .onChange(of: m.modal) { keys.close() }
      .onChange(of: m.menuSeq) { keys.close() }
      .onChange(of: m.room) { keys.close() }
      .onDisappear { keys.close() }
      .overlay(alignment: .topLeading) {
        if focused && !keys.matches.isEmpty {
          list.alignmentGuide(.top) { $0[.bottom] + 10 }
        }
      }
  }

  private var list: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text("Упомянуть").fontWeight(.semibold)
        Spacer()
        Text("↑↓   ↩   Esc").foregroundStyle(Color.muted)
      }.font(.system(size: 12)).padding(.horizontal, 9).padding(.top, 4)
      ScrollViewReader { proxy in
        ScrollView {
          LazyVStack(spacing: 0) {
            ForEach(keys.matches.indices, id: \.self) { i in
              let user = keys.matches[i]
              Button {
                keys.insert(i)
              } label: {
                HStack(spacing: 9) {
                  Avatar(uid: user.id, size: 28)
                  Text(user.s("name")).fontWeight(.medium)
                  Spacer(minLength: 3)
                  Text("@" + user.s("nick")).foregroundStyle(Color.muted)
                }.lineLimit(1).font(.system(size: 13)).padding(.horizontal, 9).frame(height: 39)
                  .background(
                    i == keys.selected ? m.accent.opacity(0.15) : .clear,
                    in: RoundedRectangle(cornerRadius: 9)
                  )
                  .contentShape(Rectangle())
              }.buttonStyle(.plain).focusable(false).accessibilityAddTraits(
                i == keys.selected ? .isSelected : []
              )
              .onHover { yes in if yes { keys.selected = i } }.id(i)
            }
          }
        }.frame(height: CGFloat(min(5, keys.matches.count)) * 39)
          .scrollBounceBehavior(.basedOnSize)
          .onChange(of: keys.selected) { _, i in proxy.scrollTo(i) }
      }
    }.padding(7).frame(maxWidth: 345)
      .background(Color.sidebar, in: RoundedRectangle(cornerRadius: 15))
      .overlay(RoundedRectangle(cornerRadius: 15).strokeBorder(Color.divider))
      .compositingGroup().shadow(color: .black.opacity(0.26), radius: 18, y: 5)
  }
}
