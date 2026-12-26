import SwiftUI

// One selection handoff when a draft crosses the compact field threshold.
// The selection is consumed only by the same chat, edit and exact text.
@MainActor final class ComposerCursor {
  private var pending: (key: String, text: String, range: NSRange)?
  func capture(key: String, text: String) {
    pending = nil
    guard let field = App.delegate.window?.firstResponder as? NSTextView,
      field.string.utf8.elementsEqual(text.utf8)
    else { return }
    pending = (key, text, field.selectedRange())
  }
  func apply(key: String, to field: NSTextView) {
    defer { pending = nil }
    guard let pending, key == pending.key, field.string.utf8.elementsEqual(pending.text.utf8),
      NSMaxRange(pending.range) <= field.string.utf16.count
    else { return }
    field.setSelectedRange(pending.range)
    field.scrollRangeToVisible(pending.range)
  }
}

// NSTextField measures the entire value at several widths on every SwiftUI
// layout pass. Keep long edits in a viewport with its own text layout.
struct LongComposer: NSViewRepresentable {
  static func needed(_ string: String) -> Bool {
    if string.utf8.count > 4096 { return true }
    var lines = 1
    for byte in string.utf8 where byte == 10 {
      lines += 1
      if lines > 64 { return true }
    }
    return false
  }
  @Binding var text: String
  @Binding var active: Bool
  let cursor: ComposerCursor
  let scope: String
  let size: CGFloat
  let design: String
  let focusRequest: Int
  let allowFocus: Bool
  let submit: () -> Void

  @MainActor final class Coordinator: NSObject, NSTextViewDelegate {
    var owner: LongComposer
    var request: Int?
    var focusTask: Task<Void, Never>?
    var updating = false
    init(_ owner: LongComposer) { self.owner = owner }
    func focus(_ view: NSTextView, request id: Int) {
      guard id != request else { return }
      request = id
      focusTask?.cancel()
      focusTask = Task { @MainActor [weak self, weak view] in
        // SwiftUI can detach the short field after installing its replacement.
        // Recheck through layout, but never reclaim focus from another editor.
        var applied = false
        for wait in [0, 16, 40, 80, 160] {
          if wait > 0 { try? await Task.sleep(for: .milliseconds(wait)) }
          guard !Task.isCancelled, let self, self.request == id, self.owner.allowFocus,
            let view, view.delegate === self else { return }
          guard let window = view.window else { continue }
          if applied && window.firstResponder !== window && window.firstResponder != nil {
            if window.firstResponder === view { continue }
            return
          }
          guard window.makeFirstResponder(view), window.firstResponder === view else { continue }
          if !applied {
            self.owner.cursor.apply(key: self.owner.scope, to: view)
            view.scrollRangeToVisible(view.selectedRange())
          }
          self.owner.active = true
          applied = true
        }
      }
    }
    func textDidChange(_ notification: Notification) {
      guard !updating, let view = notification.object as? NSTextView,
        !view.hasMarkedText()
      else { return }
      owner.text = view.string
    }
    func textDidBeginEditing(_ notification: Notification) { owner.active = true }
    func textDidEndEditing(_ notification: Notification) { owner.active = false }
    func textView(_ view: NSTextView, doCommandBy selector: Selector) -> Bool {
      guard !view.hasMarkedText(), selector == #selector(NSResponder.insertNewline(_:)) else {
        return false
      }
      if NSApp.currentEvent?.modifierFlags.contains(.shift) == true {
        view.insertNewlineIgnoringFieldEditor(nil)
      } else {
        owner.submit()
      }
      return true
    }
  }

  func makeCoordinator() -> Coordinator { Coordinator(self) }
  func makeNSView(context: Context) -> NSScrollView {
    let scroll = NSTextView.scrollableTextView()
    scroll.drawsBackground = false
    scroll.borderType = .noBorder
    scroll.autohidesScrollers = true
    scroll.hasVerticalScroller = true
    guard let view = scroll.documentView as? NSTextView else { return scroll }
    view.drawsBackground = false
    view.isRichText = false
    view.isEditable = true
    view.isSelectable = true
    view.allowsUndo = true
    view.isAutomaticSpellingCorrectionEnabled = false
    view.isAutomaticTextReplacementEnabled = false
    view.isAutomaticQuoteSubstitutionEnabled = false
    view.isAutomaticDashSubstitutionEnabled = false
    view.layoutManager?.allowsNonContiguousLayout = true
    view.textContainer?.lineFragmentPadding = 0
    view.textContainer?.widthTracksTextView = true
    view.setAccessibilityLabel("Текст сообщения")
    view.delegate = context.coordinator
    return scroll
  }
  func sizeThatFits(_ proposal: ProposedViewSize, nsView: NSScrollView, context: Context) -> CGSize?
  {
    CGSize(width: proposal.width ?? 280, height: size * 7)
  }
  func updateNSView(_ scroll: NSScrollView, context: Context) {
    guard let view = scroll.documentView as? NSTextView else { return }
    let bridge = context.coordinator
    bridge.owner = self
    bridge.updating = true
    defer { bridge.updating = false }
    let base = NSFont.systemFont(ofSize: size)
    let font =
      design == "mono"
      ? NSFont.monospacedSystemFont(ofSize: size, weight: .regular)
      : (design == "round"
        ? base.fontDescriptor.withDesign(.rounded).flatMap { NSFont(descriptor: $0, size: size) }
          ?? base : base)
    if view.font != font { view.font = font }
    if !view.hasMarkedText(), !view.string.utf8.elementsEqual(text.utf8) {
      view.string = text
      let end = NSRange(location: text.utf16.count, length: 0)
      view.setSelectedRange(end)
      view.scrollRangeToVisible(end)
    }
    if allowFocus { bridge.focus(view, request: focusRequest) }
    else { bridge.focusTask?.cancel() }
  }
  static func dismantleNSView(_ scroll: NSScrollView, coordinator: Coordinator) {
    coordinator.focusTask?.cancel()
    (scroll.documentView as? NSTextView)?.delegate = nil
  }
}
